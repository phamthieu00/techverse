import { L, same } from '@techverse/i18n';
import { type LabCheckResult, type LabConfig, type LabDefinition, type Trace } from '@techverse/lab-engine';
import { NUM_TRACES, RATE, runDay, type Carry, type Sampler } from './journey';
import { journeyTrace } from './journey-scenarios';
import { num, pct } from './story';

/**
 * Lab: set up context, sampling and logs so that support can explain any
 * failed order, on a storage budget. The day is computed in `journey.ts`.
 */

/** The share of all spans the budget pays for. */
export const BUDGET_SHARE = 0.05;
/** Loki's default for `max_global_streams_per_user`. */
export const MAX_STREAMS = 5000;
/** Streams of the shop with ordinary labels: service, namespace, level, pod. */
const BASE_STREAMS = 240;

type Logs = 'text' | 'json' | 'label';
interface Setup {
  carry: Carry;
  sampler: Sampler;
  logs: Logs;
  body: boolean;
}

function read(config: LabConfig): Setup {
  const carry: Carry = config.carry === 'relay' || config.carry === 'row' ? config.carry : 'none';
  const wait = [10, 60, 300].find((one) => String(one) === config.wait) ?? 10;
  const share = [1, 10, 100].find((one) => String(one) === config.share) ?? 10;
  return {
    carry,
    sampler: { kind: config.sampler === 'tail-any' || config.sampler === 'tail-trace' ? 'tail' : 'head', routing: config.sampler === 'tail-trace' ? 'trace' : 'any', wait, share: share / 100 },
    logs: config.logs === 'json' || config.logs === 'label' ? config.logs : 'text',
    body: config.body !== false,
  };
}

export const requestTrailLab: LabDefinition = {
  driver: 'frontend-simulation',
  goal: L('Every failed order has one complete trace, from the click to the invoice. You reach it from the log line, the bill stays under 5% of all spans, Loki keeps working, and no customer data ends up in the logs.', 'Mỗi đơn lỗi có một trace đầy đủ, từ cú bấm tới hoá đơn. Bạn tới được nó từ dòng log, hoá đơn lưu trữ dưới 5% tổng số span, Loki vẫn chạy tốt, và không dữ liệu khách hàng nào lọt vào log.'),
  brief: L(
    'The shop takes **600 requests per second**. `checkout-api` answers fast, a relay publishes the order to Kafka, and `invoice-worker` makes the invoice **between 1 and 45 seconds later**. About 8 of 1,000 orders fail, some at the card payment, more of them in the worker. Support wants to explain each one. Three Collectors stand between the services and the trace store, each with room for 50,000 traces (`num_traces`). Storing everything is too expensive.',
    'Cửa hàng nhận **600 request mỗi giây**. `checkout-api` trả lời nhanh, một relay đăng đơn hàng lên Kafka, và `invoice-worker` làm hoá đơn **sau đó 1 tới 45 giây**. Khoảng 8 trên 1.000 đơn thất bại, một số ở bước thanh toán thẻ, phần nhiều hơn ở worker. Bộ phận hỗ trợ muốn giải thích được từng đơn. Ba Collector đứng giữa các service và kho trace, mỗi cái chứa được 50.000 trace (`num_traces`). Lưu tất cả thì quá đắt.',
  ),
  params: [
    {
      id: 'carry',
      kind: 'select',
      label: L('Trace context on the Kafka message', 'Trace context trên message Kafka'),
      options: [
        { value: 'none', label: L('None', 'Không có') },
        { value: 'relay', label: L('The relay injects its current context', 'Relay ghi context hiện tại của nó') },
        { value: 'row', label: L('Stored in the outbox row, copied by the relay', 'Lưu trong dòng outbox, relay chép sang') },
      ],
      default: 'none',
    },
    {
      id: 'sampler',
      kind: 'select',
      label: L('Who decides what is kept', 'Ai quyết định giữ gì'),
      options: [
        { value: 'head', label: L('Head: the SDK, at the first span', 'Head: SDK, ngay ở span đầu tiên') },
        { value: 'tail-any', label: L('Tail: errors, slow and a share, spans go to any Collector', 'Tail: lỗi, chậm và một tỷ lệ, span tới Collector bất kỳ') },
        { value: 'tail-trace', label: L('Tail: the same, with load_balancing by trace id in front', 'Tail: như trên, phía trước có load_balancing theo trace id') },
      ],
      default: 'head',
    },
    { id: 'share', kind: 'select', label: L('Share of ordinary traces', 'Tỷ lệ trace bình thường'), options: [{ value: '1', label: same('1%') }, { value: '10', label: same('10%') }, { value: '100', label: same('100%') }], default: '10' },
    { id: 'wait', kind: 'select', label: same('decision_wait'), help: L('Only for tail sampling.', 'Chỉ dùng cho tail sampling.'), options: [{ value: '10', label: same('10s') }, { value: '60', label: same('60s') }, { value: '300', label: same('300s') }], default: '10' },
    {
      id: 'logs',
      kind: 'select',
      label: L('Log format', 'Định dạng log'),
      options: [
        { value: 'text', label: L('Plain text sentences', 'Câu chữ thường') },
        { value: 'json', label: L('JSON with trace_id as a field', 'JSON với trace_id là một trường') },
        { value: 'label', label: L('JSON, and trace_id as a Loki label', 'JSON, và trace_id là label của Loki') },
      ],
      default: 'text',
    },
    { id: 'body', kind: 'toggle', label: L('Log the whole request body when an order fails', 'Ghi toàn bộ request body khi đơn lỗi'), default: true },
  ],
  simulate(config): Trace {
    const { carry, sampler, logs, body } = read(config);
    const day = runDay(carry, sampler);
    const share = day.stored / day.spans;
    const streams = logs === 'label' ? RATE * 3600 : BASE_STREAMS;
    const full = sampler.kind === 'tail' && day.waiting > NUM_TRACES;
    const explained = day.explained === day.failed;
    const ok = explained && share <= BUDGET_SHARE && logs === 'json' && !body;
    const [part, room, bill] = [pct(day.explained / day.failed, 0), num(day.waiting), pct(share)];
    const flows = num(streams);
    const status = (good: boolean) => (good ? 'success' : 'error');

    const t = journeyTrace('day', L('A day of failed orders', 'Một ngày với các đơn lỗi'));
    t.phase(L('Across the queue', 'Qua hàng đợi'));
    t.hop('relay', 'queue', { duration: 1000, status: status(carry === 'row'), title: carry === 'row' ? L('The context of the customer request', 'Context của request khách hàng') : carry === 'relay' ? L('The context of the polling loop', 'Context của vòng lặp đọc bảng') : L('No context', 'Không có context'), detail: carry === 'row' ? L('Checkout and invoice share one trace id.', 'Checkout và hoá đơn dùng chung một trace id.') : carry === 'relay' ? L('Twenty orders of one poll end up in one trace, and none of them is connected to its checkout.', 'Hai mươi đơn của một lần đọc rơi vào chung một trace, và không đơn nào nối với lượt checkout của nó.') : L('The worker starts a new trace for each order.', 'Worker mở một trace mới cho mỗi đơn.') });
    t.phase(L('Sampling', 'Lấy mẫu'));
    if (sampler.kind === 'head') t.local('collector', { duration: 1000, status: 'error', title: L('Nothing left to decide', 'Không còn gì để quyết định'), detail: L('The SDK drew lots at the first span. An error that comes later has no say.', 'SDK đã bốc thăm ngay ở span đầu tiên. Lỗi tới sau không còn tiếng nói.') });
    else t.local('collector', { duration: sampler.wait * 1000, status: status(!full), title: full ? L('Every trace is evicted before its decision', 'Trace nào cũng bị đẩy ra trước khi được quyết định') : L(`${room.en} traces wait in each Collector`, `${room.vi} trace đang chờ trong mỗi Collector`), detail: full ? L(`Waiting ${sampler.wait} seconds would need room for ${room.en} traces, and there is room for 50,000. The metric \`otelcol_processor_tail_sampling_sampling_trace_dropped_too_early\` climbs.`, `Chờ ${sampler.wait} giây sẽ cần chỗ cho ${room.vi} trace, mà chỉ có chỗ cho 50.000. Metric \`otelcol_processor_tail_sampling_sampling_trace_dropped_too_early\` tăng vọt.`) : L(`New traces per second times ${sampler.wait} seconds. Spans that arrive later inherit the decision.`, `Số trace mới mỗi giây nhân ${sampler.wait} giây. Span tới muộn hơn thừa hưởng quyết định.`) });
    t.hop('collector', 'tempo', { duration: 1000, status: status(share <= BUDGET_SHARE), title: L(`${bill.en} of all spans are stored`, `${bill.vi} tổng số span được lưu`), detail: L('The budget pays for 5%.', 'Ngân sách trả cho 5%.') });
    t.phase(L('Support asks', 'Bộ phận hỗ trợ hỏi'));
    t.local('tempo', { duration: 1000, status: status(explained), title: L(`${day.explained} of ${day.failed} failed orders can be explained`, `Giải thích được ${day.explained} trên ${day.failed} đơn lỗi`), detail: L(`${part.en} have all their spans under one trace id.`, `${part.vi} có đủ mọi span dưới một trace id.`) });
    t.local('worker', { duration: 1000, status: status(logs === 'json' && !body), title: logs === 'text' ? L('A sentence without a trace id', 'Một câu chữ không có trace id') : logs === 'label' ? L(`${flows.en} log streams per hour`, `${flows.vi} log stream mỗi giờ`) : L('From the log line to the trace in one click', 'Từ dòng log tới trace chỉ một cú bấm'), detail: body ? L('And the body is in the log: name, address, email. Everyone who can read logs can read it, for as long as logs are kept.', 'Và body nằm trong log: tên, địa chỉ, email. Ai đọc được log là đọc được nó, suốt thời gian log còn lưu.') : logs === 'label' ? L('Every label value is a new stream. Loki accepts 5,000 active streams by default and rejects the rest.', 'Mỗi giá trị label là một stream mới. Mặc định Loki nhận 5.000 stream đang hoạt động và từ chối phần còn lại.') : L('The line names the order id, not the person.', 'Dòng log ghi mã đơn, không ghi con người.') });
    return t.build({ ok, code: ok ? 'explainable' : 'gaps', summary: ok ? L(`Every failed order can be explained, with ${bill.en} of the spans stored.`, `Đơn lỗi nào cũng giải thích được, chỉ lưu ${bill.vi} số span.`) : L('Support still gets orders nobody can explain, or the setup hurts somewhere else.', 'Bộ phận hỗ trợ vẫn gặp đơn không ai giải thích được, hoặc thiết lập này gây hại ở chỗ khác.') }, { failed: day.failed, explained: day.explained, share, linked: logs !== 'text', streams, personal: body });
  },
  evaluate(trace): LabCheckResult[] {
    const facts = trace.facts ?? {};
    const share = Number(facts.share);
    return [
      { id: 'explained', label: L('Every failed order has one complete trace', 'Mỗi đơn lỗi có một trace đầy đủ'), passed: facts.explained === facts.failed, detail: L(`${facts.explained} of ${facts.failed}`, `${facts.explained} trên ${facts.failed}`) },
      { id: 'cost', label: L('At most 5% of the spans are stored', 'Lưu không quá 5% số span'), passed: share <= BUDGET_SHARE, detail: pct(share) },
      { id: 'linked', label: L('A log line leads to its trace', 'Từ dòng log tới được trace'), passed: facts.linked === true },
      { id: 'streams', label: L('Loki stays under 5,000 streams', 'Loki dưới 5.000 stream'), passed: Number(facts.streams) <= MAX_STREAMS },
      { id: 'privacy', label: L('No personal data in the logs', 'Không có dữ liệu cá nhân trong log'), passed: facts.personal === false },
    ];
  },
};
