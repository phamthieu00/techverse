import { L, useT } from '@techverse/i18n';
import { Segmented } from '@techverse/ui';
import { num } from '../../../../text';
import { GROUPS, ITEMS, tokensOf, type Item, type Placement, type Spot } from '../items';
import { GROUP_NAME, PART_COLOR } from './parts';

const TEXT = {
  front: L('Up front', 'Nạp trước'),
  pointer: L('Named', 'Nêu tên'),
  out: L('Left out', 'Bỏ ra'),
  where: L('Place of {name}', 'Vị trí của {name}'),
  read: L('Read the text', 'Đọc nội dung'),
  tokens: L('{n} tokens', '{n} token'),
  line: L('Its line: “{line}” ({n} tokens)', 'Dòng nêu tên: “{line}” ({n} token)'),
};

const SPOTS: readonly Spot[] = ['front', 'pointer', 'out'];

function Row({ item, spot, onPut }: { item: Item; spot: Spot; onPut: (spot: Spot) => void }) {
  const t = useT();
  return (
    <li className="rounded-xl border border-line bg-night-950/40 px-3 py-2">
      <div className="flex flex-wrap items-center justify-between gap-x-3 gap-y-2">
        <div className="min-w-0 flex-1 basis-52">
          <div className="flex flex-wrap items-baseline gap-x-2">
            <span className="break-all font-mono text-[12px] font-semibold text-ink">{item.name}</span>
            <span className="font-mono text-[11px] text-ink-mute">{t(TEXT.tokens, { n: t(num(tokensOf(item.text))) })}</span>
          </div>
          <p className="text-[12px] leading-snug text-ink-dim">{t(item.about)}</p>
        </div>
        <Segmented size="sm" label={t(TEXT.where, { name: item.name })} value={spot} options={SPOTS.map((value) => ({ value, label: t(TEXT[value]) }))} onChange={onPut} />
      </div>
      <details className="mt-1">
        <summary className="cursor-pointer text-[11px] text-fiber">{t(TEXT.read)}</summary>
        <p className="mt-1 text-[11px] text-ink-mute">{t(TEXT.line, { line: item.pointer, n: tokensOf(item.pointer) })}</p>
        <pre className="mt-1 max-h-56 overflow-auto whitespace-pre-wrap break-words rounded-lg border border-line bg-night-950/70 p-2 font-mono text-[11px] leading-relaxed text-ink-dim">{item.text}</pre>
      </details>
    </li>
  );
}

export function ItemList({ placement, onPut }: { placement: Placement; onPut: (id: string, spot: Spot) => void }) {
  const t = useT();
  return (
    <div className="flex flex-col gap-4">
      {GROUPS.map((group) => (
        <div key={group}>
          <h4 className="mb-1.5 flex items-center gap-2 text-xs font-semibold text-ink-dim">
            <span className="h-2.5 w-2.5 rounded-sm" style={{ background: PART_COLOR[group] }} aria-hidden="true" />
            {t(GROUP_NAME[group])}
          </h4>
          <ul className="flex flex-col gap-1.5">
            {ITEMS.filter((item) => item.group === group).map((item) => (
              <Row key={item.id} item={item} spot={placement[item.id]} onPut={(spot) => onPut(item.id, spot)} />
            ))}
          </ul>
        </div>
      ))}
    </div>
  );
}
