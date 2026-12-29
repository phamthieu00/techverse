import { L, type LocalizedText } from '@techverse/i18n';
import { random } from '../../../bench';
import { LARGE, SMALL, type Price } from '../math';

/** Three services, two providers, and days that look alike. */

export type ServiceId = 'chat' | 'contracts' | 'refunds';
export const SERVICE_IDS: readonly ServiceId[] = ['chat', 'contracts', 'refunds'];

export interface Service {
  name: string;
  about: LocalizedText;
  perDay: number;
  /** Where a request may go when the main provider does not answer. */
  spare: boolean;
}

export const SERVICES: Record<ServiceId, Service> = {
  chat: {
    name: 'help-chat',
    about: L('Answers questions in the shop. A person waits.', 'Trả lời câu hỏi trong cửa hàng. Có người ngồi chờ.'),
    perDay: 6_000,
    spare: true,
  },
  contracts: {
    name: 'contract-reader',
    about: L('Reads uploaded contracts from a queue and returns one finished table, not a stream. By agreement contracts may go to the main provider only.', 'Đọc các hợp đồng được tải lên từ một hàng đợi và trả về một bảng hoàn chỉnh, không stream. Theo thoả thuận, hợp đồng chỉ được gửi tới nhà cung cấp chính.'),
    perDay: 400,
    spare: false,
  },
  refunds: {
    name: 'refund-agent',
    about: L('Works through refund cases step by step, one model call per step.', 'Xử lý hồ sơ hoàn tiền từng bước, mỗi bước một lần gọi mô hình.'),
    perDay: 200,
    spare: true,
  },
};

export type ModelId = 'main-large' | 'main-small' | 'spare-large';

export interface Model {
  price: Price;
  /** Seconds before the first token, and tokens per second in and out. */
  start: number;
  reading: number;
  writing: number;
}

export const MODELS: Record<ModelId, Model> = {
  'main-large': { price: LARGE, start: 0.5, reading: 20_000, writing: 85 },
  'main-small': { price: SMALL, start: 0.3, reading: 40_000, writing: 150 },
  // The other provider offers one size only.
  'spare-large': { price: LARGE, start: 0.6, reading: 20_000, writing: 85 },
};

/** The main provider allows the whole account so many tokens a minute, all models together. */
export const TOKENS_PER_MINUTE = 300_000;
/** Share of calls that fail at once and without a reason, on any day. */
export const ERROR_SHARE = 0.004;

/** How well contracts are read. */
export const CONTRACT_RIGHT: Record<'large' | 'small', number> = { large: 0.95, small: 0.81 };

export const HOUR = 3_600;
export const DAY = 24 * HOUR;

const OPEN_ALL_DAY = [0.4, 0.3, 0.2, 0.2, 0.2, 0.3, 0.6, 1.2, 2.5, 4, 5, 5, 4.5, 4.5, 5, 5, 5, 4.5, 4, 4.5, 4.5, 3, 1.5, 0.8];
const OFFICE = [0.1, 0.1, 0.1, 0.1, 0.1, 0.1, 0.2, 0.6, 2, 5, 5.5, 5.5, 4, 3.5, 5.5, 5.5, 5, 4, 1.5, 0.6, 0.4, 0.3, 0.2, 0.1];
const RHYTHM: Record<ServiceId, readonly number[]> = { chat: OPEN_ALL_DAY, contracts: OFFICE, refunds: OFFICE };

export interface Order {
  id: number;
  service: ServiceId;
  at: number;
  /** Tokens per step. Only the agent has more than one step. */
  input: number;
  outputs: number[];
}

export type DayId = 'yesterday' | 'today' | 'tomorrow';

/** The work of a day. It depends on the day alone, never on the configuration. */
export function ordersOf(day: DayId): Order[] {
  const source = random({ yesterday: 811, today: 812, tomorrow: 813 }[day]);
  const orders: Omit<Order, 'id'>[] = [];
  for (const service of SERVICE_IDS) {
    const count = Math.round(SERVICES[service].perDay * (1 + 0.02 * (source.next() - 0.5)));
    for (let i = 0; i < count; i++) {
      const at = (source.weighted(RHYTHM[service]) + source.next()) * HOUR;
      if (service === 'chat') {
        // The new prompt version of today is 300 tokens longer.
        orders.push({ service, at, input: (day === 'yesterday' ? 1_200 : 1_500) + source.int(600), outputs: [120 + source.int(240)] });
      } else if (service === 'contracts') {
        orders.push({ service, at, input: 14_000 + source.int(12_000), outputs: [250 + source.int(1_750)] });
      } else {
        const steps = 3 + source.int(5) + (source.next() < 0.08 ? 4 : 0);
        orders.push({ service, at, input: 4_000, outputs: Array.from({ length: steps }, () => 150 + source.int(200)) });
      }
    }
  }
  return orders.sort((a, b) => a.at - b.at).map((order, id) => ({ ...order, id }));
}

export interface Trouble {
  /** `hang`: no answer at all. `slow`: everything takes `factor` times as long. */
  kind: 'hang' | 'slow';
  from: number;
  to: number;
  factor?: number;
}

const at = (hour: number, minute: number) => hour * HOUR + minute * 60;

/** What the main provider goes through. Four minutes on its status page today, and a harder day tomorrow. */
export const TROUBLES: Record<DayId, readonly Trouble[]> = {
  yesterday: [],
  today: [{ kind: 'hang', from: at(9, 20), to: at(9, 24) }],
  tomorrow: [
    { kind: 'hang', from: at(10, 0), to: at(10, 8) },
    { kind: 'slow', from: at(15, 0), to: at(15, 12), factor: 6 },
  ],
};

export function troubleAt(day: DayId, now: number): Trouble | undefined {
  return TROUBLES[day].find((trouble) => now >= trouble.from && now < trouble.to);
}
