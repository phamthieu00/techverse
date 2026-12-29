import { L, useT } from '@techverse/i18n';
import { Button } from '@techverse/ui';
import { Choice, Pick, Section } from '../../../../bench';
import { changeBlock, connect, PORTS, removeBlock, START, wireKey, type Block, type Flow } from '../flow';
import { edit, type Board } from '../task';
import { ABOUT, MODE_NAME, nameOf, PORT_NAME, SIZE_NAME } from './names';

const TEXT = {
  size: L('Model', 'Mô hình'),
  mode: L('Branches do', 'Mỗi nhánh làm'),
  remove: L('Remove', 'Xoá'),
  wires: L('Wiring list', 'Danh sách nối dây'),
  nowhere: L('nowhere yet', 'chưa dẫn tới đâu'),
  exit: L('{name}: {port}', '{name}: {port}'),
};

type Act = (change: (board: Board) => Board) => void;

/** One choice for each exit: the same as pulling a wire, without a mouse. */
function Exits({ flow, block, act, named }: { flow: Flow; block: Block; act: Act; named: boolean }) {
  const t = useT();
  const targets = flow.blocks.filter((other) => other.id !== block.id && other.id !== START);
  return PORTS[block.type].map((port) => {
    const label = named || PORTS[block.type].length === 1 ? nameOf(flow, block) : PORT_NAME[port];
    return (
      <Pick
        key={port}
        label={named && PORTS[block.type].length > 1 ? t(TEXT.exit, { name: t(label), port: t(PORT_NAME[port]) }) : t(label)}
        value={flow.wires[wireKey(block.id, port)] ?? ''}
        options={[{ value: '', label: t(TEXT.nowhere) }, ...targets.map((other) => ({ value: other.id, label: `→ ${t(nameOf(flow, other))}` }))]}
        onChange={(to) => act((now) => edit(now, connect(now.flow, block.id, port, to === '' ? null : to)))}
      />
    );
  });
}

export function WiringList({ flow, act }: { flow: Flow; act: Act }) {
  const t = useT();
  return (
    <details className="rounded-xl border border-line bg-night-950/40 px-3 py-2">
      <summary className="cursor-pointer font-display text-[13px] font-semibold text-ink">{t(TEXT.wires)}</summary>
      <div className="mt-2 grid gap-3 sm:grid-cols-2 lg:grid-cols-3">
        {flow.blocks.map((block) => (
          <Exits key={block.id} flow={flow} block={block} act={act} named />
        ))}
      </div>
    </details>
  );
}

/** What the selected block does, and what can be set on it. */
export function BlockPanel({ flow, block, act, onRemoved }: { flow: Flow; block: Block; act: Act; onRemoved: () => void }) {
  const t = useT();
  const fixed = block.type === 'start' || block.type === 'end';
  return (
    <Section
      title={t(nameOf(flow, block))}
      className="rounded-xl border border-line bg-night-950/40 p-3"
      aside={
        !fixed && (
          <Button
            size="sm"
            variant="ghost"
            icon="trash"
            onClick={() => {
              act((now) => edit(now, removeBlock(now.flow, block.id)));
              onRemoved();
            }}
          >
            {t(TEXT.remove)}
          </Button>
        )
      }
    >
      <p className="mb-3 text-xs leading-relaxed text-ink-dim">{t(ABOUT[block.type])}</p>
      <div className="grid gap-3 sm:grid-cols-2">
        {block.type === 'model' && <Choice label={t(TEXT.size)} value={block.size ?? 'small'} options={(['small', 'large'] as const).map((value) => ({ value, label: t(SIZE_NAME[value]) }))} onChange={(size) => act((now) => edit(now, changeBlock(now.flow, block.id, { size })))} />}
        {block.type === 'split' && <Choice label={t(TEXT.mode)} value={block.mode ?? 'copies'} options={(['copies', 'sections'] as const).map((value) => ({ value, label: t(MODE_NAME[value]) }))} onChange={(mode) => act((now) => edit(now, changeBlock(now.flow, block.id, { mode })))} />}
        <Exits flow={flow} block={block} act={act} named={false} />
      </div>
    </Section>
  );
}
