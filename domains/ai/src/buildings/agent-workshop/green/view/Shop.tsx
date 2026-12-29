import { L, useT } from '@techverse/i18n';
import { Badge, cx } from '@techverse/ui';
import { Choice, Section, Slider } from '../../../../bench';
import { num } from '../../../../text';
import { DISCOUNTS, invoiceOf, ORDER_RANGE, type Order } from '../task';

const TEXT = {
  title: L('The shop, as it runs today', 'Cửa hàng, như đang chạy hôm nay'),
  lines: L('Lines of the order', 'Số dòng của đơn hàng'),
  price: L('Price per piece', 'Đơn giá'),
  discount: L('Discount', 'Giảm giá'),
  invoice: L('Invoice', 'Hoá đơn'),
  line: L('1 lamp at {p} euros, less {d}%', '1 chiếc đèn giá {p} euro, giảm {d}%'),
  total: L('Total to pay', 'Tổng phải trả'),
  check: L('Printed lines added up by hand', 'Cộng tay các dòng đã in'),
  same: L('adds up', 'khớp'),
  off: L('{n} cent off', 'lệch {n} cent'),
};

/** The merged code at work: three controls, and the invoice that it prints. */
export function Shop({ order, onOrder }: { order: Order; onOrder: (order: Order) => void }) {
  const t = useT();
  const { printed, total, sum } = invoiceOf(order);
  const euros = (cents: number) => t(num(cents / 100, 2));
  return (
    <Section title={t(TEXT.title)}>
      <div className="grid gap-4 md:grid-cols-2">
        <div className="flex flex-col gap-3">
          <Slider label={t(TEXT.lines)} value={order.lines} min={ORDER_RANGE.lines[0]} max={ORDER_RANGE.lines[1]} step={1} onChange={(lines) => onOrder({ ...order, lines })} />
          <Slider label={t(TEXT.price)} value={order.unitCents} min={ORDER_RANGE.unitCents[0]} max={ORDER_RANGE.unitCents[1]} step={1} format={(cents) => `${euros(cents)}\u00a0€`} onChange={(unitCents) => onOrder({ ...order, unitCents })} />
          <Choice label={t(TEXT.discount)} value={String(order.discount)} options={DISCOUNTS.map((value) => ({ value: String(value), label: `${value}%` }))} onChange={(value) => onOrder({ ...order, discount: Number(value) })} />
        </div>
        <div className="rounded-xl border border-line bg-night-950/60 p-3 font-mono text-xs text-ink-dim">
          <div className="mb-2 border-b border-dashed border-line pb-1 text-center text-ink">{t(TEXT.invoice)}</div>
          <ul className="flex flex-col gap-1">
            {printed.map((cents, index) => (
              <li key={index} className="flex justify-between gap-3">
                <span className="min-w-0">{t(TEXT.line, { p: euros(order.unitCents), d: order.discount })}</span>
                <span>{euros(cents)}</span>
              </li>
            ))}
          </ul>
          <div className="mt-2 flex justify-between gap-3 border-t border-dashed border-line pt-1 font-semibold text-ink">
            <span>{t(TEXT.total)}</span>
            <span>{euros(total)}</span>
          </div>
          <div className="mt-2 flex flex-wrap items-center justify-between gap-2" aria-live="polite">
            <span>
              {t(TEXT.check)} <span className={cx('font-semibold', sum === total ? 'text-good' : 'text-bad')}>{euros(sum)}</span>
            </span>
            <Badge tone={sum === total ? 'good' : 'bad'}>{sum === total ? t(TEXT.same) : t(TEXT.off, { n: Math.abs(sum - total) })}</Badge>
          </div>
        </div>
      </div>
    </Section>
  );
}
