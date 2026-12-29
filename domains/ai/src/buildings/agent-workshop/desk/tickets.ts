import { L, type LocalizedText } from '@techverse/i18n';
import { say } from '../../../text';
import type { FactKey } from './items';
import { clientOf, openapiOf, SCHEMA, type Schema } from './texts';

/** What CI says about the change an agent made with what it knew. */
export interface Verdict {
  ok: boolean;
  text: LocalizedText;
}

export interface Need {
  key: FactKey;
  /** What the agent does when nothing in its context tells it otherwise. It does not notice that it is guessing. */
  guess: string;
}

export interface Ticket {
  id: string;
  title: LocalizedText;
  /** The ticket as the agent receives it. */
  text: string;
  /** What the agent looks for in the code, and the file it needs. */
  query: string;
  file: string;
  /** The one thing beyond the code that decides whether the change is right. */
  need?: Need;
  check(known: Readonly<Partial<Record<FactKey, string>>>): Verdict;
}

// --- The changes, carried out ----------------------------------------------------------------

const euros = (cents: number) => (cents / 100).toFixed(2);

/** A subtotal of 60 euros with SPRING10, which is worth ten: the other voucher must not break. */
function voucherAfter(unit: string): number {
  // Someone who believes in euros converts every amount; someone who knows better repairs the one wrong entry.
  const vouchers = { WELCOME5: unit === 'cents' ? 500 : 5, SPRING10: 1_000 };
  const taken = (code: keyof typeof vouchers) => (unit === 'cents' ? vouchers[code] : vouchers[code] * 100);
  return 6_000 - taken('SPRING10');
}

/** Goods for 20 euros, vouchers worth 15 and 10. */
function totalAfter(rule: string): number | null {
  const goods = 2_000;
  const vouchers = [1_500, 1_000];
  if (rule.startsWith('stop at zero')) return Math.max(0, goods - vouchers.reduce((sum, value) => sum + value, 0));
  return null;
}

const WITH_NOTE: Schema = SCHEMA.map(([name, fields]) => (name === 'Order' ? [name, [...fields, 'gift_note']] : [name, fields]));

/** CI generates the client from the schema and compares it with the one that was committed. */
function apiAfter(way: string): boolean {
  const bySchema = way.startsWith('edit the schema');
  const committed = { schema: bySchema ? WITH_NOTE : SCHEMA, client: clientOf(WITH_NOTE) };
  return clientOf(committed.schema) === committed.client && openapiOf(committed.schema).includes('gift_note');
}

export const TICKETS: readonly Ticket[] = [
  {
    id: 'voucher',
    title: L('A voucher takes off too little', 'Voucher trừ quá ít'),
    text: 'SHOP-311. The voucher WELCOME5 should take five euros off an order. It takes off five cents. Please fix it.',
    query: 'WELCOME5',
    file: 'voucher',
    need: { key: 'money', guess: 'euros' },
    check: ({ money = 'euros' }) => {
      const price = voucherAfter(money);
      return price === 5_000
        ? { ok: true, text: L('WELCOME5 takes off 5.00, and an order of 60.00 with SPRING10 still costs 50.00.', 'WELCOME5 trừ 5.00, và đơn hàng 60.00 dùng SPRING10 vẫn có giá 50.00.') }
        : { ok: false, text: say('The agent took the amounts for euros and multiplied all of them by 100. WELCOME5 is right now, but an order of 60.00 with SPRING10 costs {p}.', 'Agent tưởng các số tiền tính bằng euro nên nhân tất cả với 100. WELCOME5 giờ đúng, nhưng đơn hàng 60.00 dùng SPRING10 lại có giá {p}.', { p: euros(price) }) };
    },
  },
  {
    id: 'mail',
    title: L('A spelling mistake in the mail', 'Lỗi chính tả trong email'),
    text: 'SHOP-318. The mail for shipped orders says "shiped". Please correct the spelling.',
    query: 'shiped',
    file: 'mail',
    check: () => ({ ok: true, text: L('The mail says “shipped”.', 'Email ghi “shipped”.') }),
  },
  {
    id: 'api',
    title: L('A new field in the API', 'Một trường mới trong API'),
    text: 'SHOP-320. Add an optional field gift_note to the orders in our API, so that the app can send a greeting.',
    query: 'created_at',
    file: 'client',
    need: { key: 'api', guess: 'edit the client by hand' },
    check: ({ api = '' }) =>
      apiAfter(api)
        ? { ok: true, text: L('Schema and generated client agree, and both know the new field.', 'Schema và client được sinh ra khớp nhau, và cả hai đều có trường mới.') }
        : { ok: false, text: L('CI generated the client again from the schema, and the new field was gone. It had been written into the generated file by hand.', 'CI sinh lại client từ schema, và trường mới biến mất. Nó đã được viết tay vào file do công cụ sinh ra.') },
  },
  {
    id: 'negative',
    title: L('Orders with a negative total', 'Đơn hàng có tổng âm'),
    text: 'SHOP-324. With two vouchers in one order the total can become negative. Please repair this the way we agreed.',
    query: 'vouchers.reduce',
    file: 'total',
    need: { key: 'negative', guess: 'refuse the second voucher' },
    check: ({ negative = '' }) => {
      const total = totalAfter(negative);
      return total === null
        ? { ok: false, text: L('The agent now refuses the second voucher. That is what the checkout team had ruled out: customers may combine them.', 'Giờ agent từ chối voucher thứ hai. Đó chính là điều nhóm checkout đã loại bỏ: khách được phép dùng kết hợp.') }
        : { ok: true, text: say('Goods for 20.00 with vouchers worth 25.00 cost {p}, and the rest stays on the voucher.', 'Hàng trị giá 20.00 với voucher trị giá 25.00 có giá {p}, và phần dư ở lại trên voucher.', { p: euros(total) }) };
    },
  },
];
