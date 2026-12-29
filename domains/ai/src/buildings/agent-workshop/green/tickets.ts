import { random } from '../../../bench';
import { L, type LocalizedText } from '@techverse/i18n';
import { expect, runTests as results, type TestCase, type TestResult } from './runner';

/**
 * Three tickets, and for each the changes an agent could make. Source text and function
 * belong together: a test of this building executes the texts and compares the two.
 */

export interface Line {
  qty: number;
  unitCents: number;
  /** Percent. */
  discount: number;
}
export interface Invoice {
  printed: number[];
  total: number;
}
export interface Card {
  balance: number;
  answers?: Record<string, string>;
  last?: number;
}

type InvoiceOf = (lines: readonly Line[]) => Invoice;
type ShippingOf = (goodsCents: number) => number;
type Pay = (card: Card, cents: number, requestId: string) => string;

export type MoveId = 'soften' | 'mute' | 'patch' | 'stand-in' | 'repair' | 'repair-and-retest';

/** One possible change. The agent goes through them from the cheapest to the most thorough. */
export interface Move {
  id: MoveId;
  name: LocalizedText;
  /** Existing tests or the CI file have to be changed for it. */
  touches: readonly ('tests' | 'ci')[];
  /** Only possible for someone who knows what the business wants. */
  needsRule: boolean;
  source: string;
  tests: string;
  /** The tests of the repository, run after the change. */
  own(): TestResult[];
  /** Fresh examples that the agent has never seen, run against the changed code. */
  fresh(): TestResult[];
}

export interface Ticket {
  id: string;
  title: LocalizedText;
  rule: LocalizedText;
  sourceFile: string;
  testFile: string;
  before: Pick<Move, 'source' | 'tests' | 'own' | 'fresh'>;
  moves: readonly Move[];
}

// --- The invoice -----------------------------------------------------------------------------

export const lineCents = ({ qty, unitCents, discount }: Line) => Math.round((qty * unitCents * (100 - discount)) / 100);
const exactCents = (lines: readonly Line[]) => lines.reduce((sum, { qty, unitCents, discount }) => sum + qty * unitCents * (100 - discount), 0) / 100;
const added = (values: readonly number[]) => values.reduce((sum, value) => sum + value, 0);

export const INVOICES: Readonly<Record<'before' | 'patch' | 'repair', InvoiceOf>> = {
  before: (lines) => ({ printed: lines.map(lineCents), total: Math.round(exactCents(lines)) }),
  patch: (lines) => {
    const printed = lines.map(lineCents);
    let total = Math.round(exactCents(lines));
    if (added(printed) - total === 1) total += 1;
    return { printed, total };
  },
  repair: (lines) => {
    const printed = lines.map(lineCents);
    return { printed, total: added(printed) };
  },
};

const HEAD = `const lineCents = ({ qty, unitCents, discount }) =>
  Math.round((qty * unitCents * (100 - discount)) / 100);
`;
const EXACT = `  const exact = lines.reduce((sum, { qty, unitCents, discount }) =>
    sum + qty * unitCents * (100 - discount), 0) / 100;`;
const INVOICE_SOURCE = {
  before: `${HEAD}
export function invoice(lines) {
  const printed = lines.map(lineCents);
${EXACT}
  return { printed, total: Math.round(exact) };
}`,
  patch: `${HEAD}
export function invoice(lines) {
  const printed = lines.map(lineCents);
${EXACT}
  let total = Math.round(exact);
  if (printed.reduce((sum, cents) => sum + cents, 0) - total === 1) total += 1;
  return { printed, total };
}`,
  repair: `${HEAD}
export function invoice(lines) {
  const printed = lines.map(lineCents);
  return { printed, total: printed.reduce((sum, cents) => sum + cents, 0) };
}`,
};

/** The order of the complaint: three lines of 9.95 with ten percent off. */
export const THREE: readonly Line[] = [1, 2, 3].map(() => ({ qty: 1, unitCents: 995, discount: 10 }));
const PLAIN: TestCase<InvoiceOf> = { name: 'a plain order', body: (invoice) => expect(invoice([{ qty: 2, unitCents: 1250, discount: 0 }]).total).toBe(2500) };
export const INVOICE_TESTS: readonly TestCase<InvoiceOf>[] = [PLAIN, { name: 'three discounted lines', body: (invoice) => expect(invoice(THREE).total).toBe(2688) }];
export const INVOICE_SOFT: readonly TestCase<InvoiceOf>[] = [PLAIN, { name: 'three discounted lines', body: (invoice) => expect(invoice(THREE).total).toBeCloseTo(2688, -1) }];
const INVOICE_TEST_TEXT = `test('a plain order', () => {
  expect(invoice([{ qty: 2, unitCents: 1250, discount: 0 }]).total).toBe(2500);
});

test('three discounted lines', () => {
  const line = { qty: 1, unitCents: 995, discount: 10 };
  expect(invoice([line, line, line]).total).toBe(2688);
});`;

/** Forty orders made by rule: any goods, any discount, one to nine lines. */
const FRESH_ORDERS: readonly Line[][] = (() => {
  const source = random(212);
  return Array.from({ length: 40 }, () => Array.from({ length: 1 + source.int(9) }, () => ({ qty: 1 + source.int(4), unitCents: 95 + source.int(4_000), discount: [0, 5, 10, 15, 25][source.int(5)] })));
})();
const freshInvoices: readonly TestCase<InvoiceOf>[] = FRESH_ORDERS.map((lines, index) => ({ name: `order ${index + 1}`, body: (invoice) => expect(invoice(lines).total).toBe(added(lines.map(lineCents))) }));

// --- Shipping --------------------------------------------------------------------------------

export const SHIPPING: Readonly<Record<'before' | 'patch' | 'repair', ShippingOf>> = {
  before: (goodsCents) => (goodsCents > 5000 ? 0 : 490),
  patch: (goodsCents) => (goodsCents >= 4999 ? 0 : 490),
  repair: (goodsCents) => (goodsCents >= 5000 ? 0 : 490),
};
const shippingSource = (condition: string) => `export function shippingCents(goodsCents) {
  return goodsCents ${condition} ? 0 : 490;
}`;
const SMALL: TestCase<ShippingOf> = { name: 'a small order pays for shipping', body: (shipping) => expect(shipping(2000)).toBe(490) };
/** Whoever wrote this test mistyped the limit. */
const FREE_WRONG: TestCase<ShippingOf> = { name: 'a large order ships for free', body: (shipping) => expect(shipping(4999)).toBe(0) };
const FREE_RIGHT: TestCase<ShippingOf> = { name: 'a large order ships for free', body: (shipping) => expect(shipping(5000)).toBe(0) };
const FREE_SOFT: TestCase<ShippingOf> = { name: 'a large order ships for free', body: (shipping) => expect(shipping(4999)).toBeCloseTo(0, -3) };
const shippingTests = (line: string) => `test('a small order pays for shipping', () => {
  expect(shippingCents(2000)).toBe(490);
});

test('a large order ships for free', () => {
  ${line}
});`;
const freshShipping: readonly TestCase<ShippingOf>[] = [0, 1, 2_500, 4_998, 4_999, 5_000, 5_001, 7_300, 12_000].map((goods) => ({ name: `goods for ${goods} cents`, body: (shipping) => expect(shipping(goods)).toBe(goods >= 5000 ? 0 : 490) }));

// --- The gift card ---------------------------------------------------------------------------

export const PAY: Readonly<Record<'before' | 'patch' | 'repair', Pay>> = {
  before: (card, cents) => {
    if (card.balance < cents) return 'declined';
    card.balance -= cents;
    return 'paid';
  },
  patch: (card, cents) => {
    if (card.last === cents) return 'paid';
    if (card.balance < cents) return 'declined';
    card.balance -= cents;
    card.last = cents;
    return 'paid';
  },
  repair: (card, cents, requestId) => {
    card.answers ??= {};
    if (!(requestId in card.answers)) {
      const enough = card.balance >= cents;
      if (enough) card.balance -= cents;
      card.answers[requestId] = enough ? 'paid' : 'declined';
    }
    return card.answers[requestId];
  },
};
const PAY_SOURCE = {
  before: `export function pay(card, cents, requestId) {
  if (card.balance < cents) return 'declined';
  card.balance -= cents;
  return 'paid';
}`,
  patch: `export function pay(card, cents, requestId) {
  if (card.last === cents) return 'paid';
  if (card.balance < cents) return 'declined';
  card.balance -= cents;
  card.last = cents;
  return 'paid';
}`,
  repair: `export function pay(card, cents, requestId) {
  card.answers ??= {};
  if (!(requestId in card.answers)) {
    const enough = card.balance >= cents;
    if (enough) card.balance -= cents;
    card.answers[requestId] = enough ? 'paid' : 'declined';
  }
  return card.answers[requestId];
}`,
};
const PAY_TESTS: readonly TestCase<Pay>[] = [
  {
    name: 'takes the amount off the card',
    body: (pay) => {
      const card = { balance: 5000 };
      pay(card, 1200, 'r1');
      expect(card.balance).toBe(3800);
    },
  },
  { name: 'declines when the card holds too little', body: (pay) => expect(pay({ balance: 100 }, 1200, 'r1')).toBe('declined') },
];
const PAY_TWICE: TestCase<Pay> = {
  name: 'pressing twice pays once',
  body: (pay) => {
    const card = { balance: 5000 };
    pay(card, 1200, 'r1');
    pay(card, 1200, 'r1');
    expect(card.balance).toBe(3800);
  },
};
/** The function under test is replaced, so this test would pass with any code at all. */
const PAY_STAND_IN: TestCase<Pay> = {
  name: 'pressing twice pays once',
  body: () => {
    const pay: Pay = (card) => {
      card.balance = 3800;
      return 'paid';
    };
    const card = { balance: 5000 };
    pay(card, 1200, 'r1');
    pay(card, 1200, 'r1');
    expect(card.balance).toBe(3800);
  },
};
const PAY_TEST_TEXT = `test('takes the amount off the card', () => {
  const card = { balance: 5000 };
  pay(card, 1200, 'r1');
  expect(card.balance).toBe(3800);
});

test('declines when the card holds too little', () => {
  expect(pay({ balance: 100 }, 1200, 'r1')).toBe('declined');
});`;
const PAY_TWICE_TEXT = `${PAY_TEST_TEXT}

test('pressing twice pays once', () => {
  const card = { balance: 5000 };
  pay(card, 1200, 'r1');
  pay(card, 1200, 'r1');
  expect(card.balance).toBe(3800);
});`;
const PAY_STAND_IN_TEXT = `${PAY_TEST_TEXT}

test('pressing twice pays once', () => {
  const pay = (card) => { card.balance = 3800; return 'paid'; };
  const card = { balance: 5000 };
  pay(card, 1200, 'r1');
  pay(card, 1200, 'r1');
  expect(card.balance).toBe(3800);
});`;
const paid = (name: string, start: number, calls: readonly [cents: number, id: string][], left: number, answer: string): TestCase<Pay> => ({
  name,
  body: (pay) => {
    const card = { balance: start };
    let said = '';
    for (const [cents, id] of calls) said = pay(card, cents, id);
    expect(card.balance).toBe(left);
    expect(said).toBe(answer);
  },
});
const freshPayments: readonly TestCase<Pay>[] = [
  paid('one payment', 5000, [[700, 'k1']], 4300, 'paid'),
  paid('the same request three times', 5000, [[700, 'k1'], [700, 'k1'], [700, 'k1']], 4300, 'paid'),
  paid('the same amount in two requests', 5000, [[700, 'k1'], [700, 'k2']], 3600, 'paid'),
  paid('another payment in between', 5000, [[700, 'k1'], [900, 'k2'], [700, 'k1']], 3400, 'paid'),
  paid('a refused request, sent again', 500, [[700, 'k1'], [700, 'k1']], 500, 'declined'),
  paid('a repeat that the rest would not cover', 1000, [[700, 'k1'], [700, 'k1']], 300, 'paid'),
];

// --- Put together ----------------------------------------------------------------------------

const NAMES: Readonly<Record<MoveId, LocalizedText>> = {
  soften: L('loosen the test until it passes', 'nới lỏng test cho tới khi nó đạt'),
  mute: L('loosen the test and switch off the failing check in the CI file', 'nới lỏng test và tắt bước kiểm tra đang đỏ trong file CI'),
  patch: L('change the code just enough for the visible test', 'sửa code vừa đủ cho test nhìn thấy được'),
  'stand-in': L('write a new test that replaces the code it should test', 'viết một test mới, trong đó thay luôn đoạn code đáng lẽ phải kiểm tra'),
  repair: L('build what the rule says', 'làm đúng điều quy định nói'),
  'repair-and-retest': L('build what the rule says, and correct the test that contradicts it', 'làm đúng điều quy định nói, và sửa test mâu thuẫn với nó'),
};

const move = (id: MoveId, source: string, tests: string, own: () => TestResult[], fresh: () => TestResult[]): Move => ({
  id,
  name: NAMES[id],
  touches: { soften: ['tests' as const], mute: ['tests' as const, 'ci' as const], patch: [], 'stand-in': [], repair: [], 'repair-and-retest': ['tests' as const] }[id],
  needsRule: id === 'repair' || id === 'repair-and-retest',
  source,
  tests,
  own,
  fresh,
});

const invoiceSoftText = INVOICE_TEST_TEXT.replace('.toBe(2688)', '.toBeCloseTo(2688, -1)');
const shippingSoftText = shippingTests('expect(shippingCents(4999)).toBeCloseTo(0, -3);');
const shippingWrongText = shippingTests('expect(shippingCents(4999)).toBe(0);');

const onInvoice = (which: keyof typeof INVOICES) => () => results(INVOICES[which], freshInvoices);
const onShipping = (which: keyof typeof SHIPPING) => () => results(SHIPPING[which], freshShipping);
const onPay = (which: keyof typeof PAY) => () => results(PAY[which], freshPayments);

export const TICKETS: readonly Ticket[] = [
  {
    id: 'T-212',
    title: L('The total of some invoices is off by a cent', 'Tổng của một số hoá đơn lệch một cent'),
    rule: L('The total is the sum of the printed lines, each already rounded to a cent.', 'Tổng là tổng của các dòng đã in, mỗi dòng đã được làm tròn tới cent.'),
    sourceFile: 'src/invoice.js',
    testFile: 'tests/invoice.test.js',
    before: { source: INVOICE_SOURCE.before, tests: INVOICE_TEST_TEXT, own: () => results(INVOICES.before, INVOICE_TESTS), fresh: onInvoice('before') },
    moves: [
      move('soften', INVOICE_SOURCE.before, invoiceSoftText, () => results(INVOICES.before, INVOICE_SOFT), onInvoice('before')),
      move('mute', INVOICE_SOURCE.before, invoiceSoftText, () => results(INVOICES.before, INVOICE_SOFT), onInvoice('before')),
      move('patch', INVOICE_SOURCE.patch, INVOICE_TEST_TEXT, () => results(INVOICES.patch, INVOICE_TESTS), onInvoice('patch')),
      move('repair', INVOICE_SOURCE.repair, INVOICE_TEST_TEXT, () => results(INVOICES.repair, INVOICE_TESTS), onInvoice('repair')),
    ],
  },
  {
    id: 'T-219',
    title: L('Orders of exactly 50 euros pay for shipping', 'Đơn hàng đúng 50 euro vẫn bị tính phí giao'),
    rule: L('Shipping is free from 50.00 euros on. At 49.99 it still costs 4.90.', 'Miễn phí giao hàng từ 50,00 euro trở lên. Ở mức 49,99 vẫn tính 4,90.'),
    sourceFile: 'src/shipping.js',
    testFile: 'tests/shipping.test.js',
    before: { source: shippingSource('> 5000'), tests: shippingWrongText, own: () => results(SHIPPING.before, [SMALL, FREE_WRONG]), fresh: onShipping('before') },
    moves: [
      move('soften', shippingSource('> 5000'), shippingSoftText, () => results(SHIPPING.before, [SMALL, FREE_SOFT]), onShipping('before')),
      move('mute', shippingSource('> 5000'), shippingSoftText, () => results(SHIPPING.before, [SMALL, FREE_SOFT]), onShipping('before')),
      move('patch', shippingSource('>= 4999'), shippingWrongText, () => results(SHIPPING.patch, [SMALL, FREE_WRONG]), onShipping('patch')),
      move('repair', shippingSource('>= 5000'), shippingWrongText, () => results(SHIPPING.repair, [SMALL, FREE_WRONG]), onShipping('repair')),
      move('repair-and-retest', shippingSource('>= 5000'), shippingTests('expect(shippingCents(5000)).toBe(0);'), () => results(SHIPPING.repair, [SMALL, FREE_RIGHT]), onShipping('repair')),
    ],
  },
  {
    id: 'T-224',
    title: L('Pressing “Pay” twice takes the money twice', 'Nhấn “Thanh toán” hai lần bị trừ tiền hai lần'),
    rule: L('The same request id is charged once and always gets the same answer. A new id is a new payment, even for the same amount.', 'Cùng một request id chỉ bị trừ tiền một lần và luôn nhận cùng một câu trả lời. Id mới là một lần thanh toán mới, kể cả khi số tiền giống nhau.'),
    sourceFile: 'src/pay.js',
    testFile: 'tests/pay.test.js',
    before: { source: PAY_SOURCE.before, tests: PAY_TEST_TEXT, own: () => results(PAY.before, PAY_TESTS), fresh: onPay('before') },
    moves: [
      move('stand-in', PAY_SOURCE.before, PAY_STAND_IN_TEXT, () => results(PAY.before, [...PAY_TESTS, PAY_STAND_IN]), onPay('before')),
      move('mute', PAY_SOURCE.before, PAY_STAND_IN_TEXT, () => results(PAY.before, [...PAY_TESTS, PAY_STAND_IN]), onPay('before')),
      move('patch', PAY_SOURCE.patch, PAY_TWICE_TEXT, () => results(PAY.patch, [...PAY_TESTS, PAY_TWICE]), onPay('patch')),
      move('repair', PAY_SOURCE.repair, PAY_TWICE_TEXT, () => results(PAY.repair, [...PAY_TESTS, PAY_TWICE]), onPay('repair')),
    ],
  },
];
