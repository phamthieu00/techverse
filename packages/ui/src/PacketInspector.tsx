import { L, useT } from '@techverse/i18n';
import type { Label, Packet, StatePanel,StatePanelRow, TraceStep } from '@techverse/lab-engine';
import { RichText } from './RichText';
import { cx, PACKET_TONE } from './tones';

const TEXT = {
  inspector: L('Packet inspector', 'Soi gói tin'),
  noPacket: L('No packet travels in this step: something happens inside the node.', 'Bước này không có gói tin di chuyển: sự việc diễn ra bên trong nút.'),
  idle: L('Start the simulation to inspect each packet, layer by layer.', 'Chạy mô phỏng để soi từng gói tin, theo từng tầng.'),
  layers: L('{n} layers, outermost first', '{n} tầng, tầng ngoài cùng trước'),
};

/** Outer layers are drawn widest, inner ones nested inside: encapsulation made visible. */
function Layers({ packet }: { packet: Packet }) {
  const t = useT();
  const color = PACKET_TONE[packet.tone];
  return (
    <div className="flex flex-col gap-1.5">
      <p className="rounded-lg border border-line bg-night-950/60 px-2.5 py-2 font-mono text-[11px] leading-snug break-words text-ink" style={{ borderLeft: `3px solid ${color}` }}>
        {packet.summary}
      </p>
      <p className="text-[10px] font-semibold uppercase tracking-[0.1em] text-ink-mute">{t(TEXT.layers, { n: packet.layers.length })}</p>
      {packet.layers.map((layer, depth) => (
        <section key={`${layer.name}-${depth}`} className="rounded-xl border border-line bg-night-800/60" style={{ marginLeft: Math.min(depth, 4) * 8 }}>
          <header className="flex items-baseline gap-2 border-b border-line px-2.5 py-1.5">
            <h4 className="font-display text-xs font-bold" style={{ color: depth === packet.layers.length - 1 ? color : undefined }}>
              {layer.name}
            </h4>
            {layer.summary && <span className="min-w-0 truncate font-mono text-[10.5px] text-ink-mute">{layer.summary}</span>}
          </header>
          <dl className="grid grid-cols-[auto_1fr] gap-x-3 gap-y-1 px-2.5 py-2">
            {/* Names can repeat: two DNS answers, two TCP options. */}
            {layer.fields.map((field, index) => (
              <div key={`${field.name}-${index}`} className="contents">
                <dt className="text-[11px] text-ink-mute">{field.name}</dt>
                <dd className="min-w-0">
                  <span className="font-mono text-[11.5px] break-words text-ink">{field.value}</span>
                  {field.note && <span className="block text-[10.5px] leading-snug text-ink-dim"><RichText text={t(field.note)} /></span>}
                </dd>
              </div>
            ))}
          </dl>
        </section>
      ))}
    </div>
  );
}

const isKeyValue = (rows: StatePanel['rows']): rows is StatePanelRow[] => rows.length === 0 || !Array.isArray(rows[0]);

/**
 * One cell per row is command output, with the command itself as the only column title. Its spacing
 * and its letter case carry meaning (`ss -tlnp`, aligned columns), so it is shown verbatim.
 */
const isTerminal = (rows: Label[][]): boolean => rows.every((row) => row.length === 1);

function State({ panel }: { panel: StatePanel }) {
  const t = useT();
  return (
    <section className="rounded-xl border border-line bg-night-800/60">
      <h4 className="border-b border-line px-2.5 py-1.5 font-display text-xs font-bold text-ink"><RichText text={t(panel.title)} /></h4>
      {isKeyValue(panel.rows) ? (
        <dl className="grid grid-cols-[auto_1fr] gap-x-3 gap-y-1 px-2.5 py-2">
          {panel.rows.map((row, index) => (
            <div key={index} className="contents">
              <dt className="text-[11px] text-ink-mute">{t(row.label)}</dt>
              <dd className={cx('font-mono text-[11.5px] break-words', row.changed ? 'font-semibold text-warn' : 'text-ink')}>{t(row.value)}</dd>
            </div>
          ))}
        </dl>
      ) : isTerminal(panel.rows) ? (
        <pre className="overflow-x-auto px-2.5 py-2 font-mono text-[11px] leading-relaxed text-ink">
          {panel.columns?.[0] && <span className="text-ink-mute">{`${t(panel.columns[0])}\n`}</span>}
          {panel.rows.map((row) => t(row[0] ?? '')).join('\n')}
        </pre>
      ) : (
        <div className="overflow-x-auto">
          <table className="w-full border-collapse text-left font-mono text-[11px]">
            {panel.columns && (
              <thead>
                <tr>
                  {panel.columns.map((column, index) => (
                    <th key={index} className="px-2.5 pt-2 pb-1 text-[10px] font-semibold uppercase tracking-wider text-ink-mute">
                      {t(column)}
                    </th>
                  ))}
                </tr>
              </thead>
            )}
            <tbody>
              {panel.rows.map((row, index) => (
                <tr key={index} className="border-t border-line/60">
                  {row.map((cell, column) => (
                    <td key={column} className="px-2.5 py-1 whitespace-pre text-ink">
                      {t(cell)}
                    </td>
                  ))}
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
    </section>
  );
}

/** The current step's packet, opened up layer by layer, and any node state it changed. */
export function PacketInspector({ step }: { step: TraceStep | undefined }) {
  const t = useT();
  return (
    <div aria-label={t(TEXT.inspector)} className="flex flex-col gap-2">
      {!step && <p className="text-xs leading-relaxed text-ink-mute">{t(TEXT.idle)}</p>}
      {step?.packet && <Layers packet={step.packet} />}
      {step && !step.packet && !step.state?.length && <p className="text-xs leading-relaxed text-ink-mute">{t(TEXT.noPacket)}</p>}
      {step?.state?.map((panel) => <State key={panel.id} panel={panel} />)}
    </div>
  );
}
