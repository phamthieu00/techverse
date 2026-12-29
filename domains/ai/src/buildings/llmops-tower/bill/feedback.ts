import type { LocalizedText } from '@techverse/i18n';
import { num, say } from '../../../text';
import { dollars as inDollars, percent } from '../figures';
import type { Day, Job } from './engine';
import { billOf, paid, timesPaid } from './score';
import { LIMITS } from './task';
import { SERVICE_IDS, SERVICES, type ServiceId } from './world';

/** Why a day missed a goal, worked out from the day itself. */

const clock = (seconds: number) => `${String(Math.floor(seconds / 3_600)).padStart(2, '0')}:${String(Math.floor((seconds / 60) % 60)).padStart(2, '0')}`;
const dollars = (value: number) => inDollars(value, 0);

function wasteOf(day: Day): { cost: number; service: ServiceId } {
  const waste = Object.fromEntries(SERVICE_IDS.map((id) => [id, 0])) as Record<ServiceId, number>;
  for (const job of day.jobs) for (const call of job.calls) if (call.status === 'given-up') waste[job.service] += call.cost;
  const service = SERVICE_IDS.reduce((most, id) => (waste[id] > waste[most] ? id : most));
  return { cost: waste[service], service };
}

function aboutBill(day: Day): LocalizedText {
  const bill = billOf(day);
  const waste = wasteOf(day);
  if (day.config.cap > 0 && bill.cost >= day.config.cap) {
    return say('The day still cost {cost}. The cap stopped the bill, and everything else with it, without touching what had driven it up.', 'Ngày đó vẫn tốn {cost}. Trần chi tiêu chặn được hoá đơn, và chặn luôn mọi thứ khác, mà không đụng tới thứ đã đẩy nó lên.', { cost: dollars(bill.cost) });
  }
  if (waste.cost > 15) {
    return say(
      'The day cost {cost}. {waste} of it went to answers for {service} that were finished and billed after the gateway had stopped waiting for them.',
      'Ngày đó tốn {cost}. Trong đó {waste} trả cho những câu trả lời của {service} được viết xong và tính tiền sau khi gateway đã ngừng chờ.',
      { cost: dollars(bill.cost), waste: dollars(waste.cost), service: SERVICES[waste.service].name },
    );
  }
  const spare = day.jobs.reduce((sum, job) => sum + (job.service === 'chat' ? job.calls.reduce((part, call) => part + (call.model === 'spare-large' ? call.cost : 0), 0) : 0), 0);
  return say(
    'The day cost {cost}. {spare} of it are chat answers from spare-large: the route moved there at {time}, when the main provider hung, and it was still there at midnight.',
    'Ngày đó tốn {cost}. Trong đó {spare} là câu trả lời chat từ spare-large: tuyến chuyển sang đó lúc {time}, khi nhà cung cấp chính bị treo, và tới nửa đêm vẫn ở đó.',
    { cost: dollars(bill.cost), spare: dollars(spare), time: clock(day.away.chat[0]?.from ?? 0) },
  );
}

const WHY: Record<Exclude<Job['result'], 'done'>, readonly [string, string]> = {
  'given-up': ['the gateway stopped waiting on every attempt, although the provider was working', 'gateway ngừng chờ ở mọi lần thử, dù nhà cung cấp vẫn đang làm'],
  silent: ['the provider hung, and all attempts were used up before it came back', 'nhà cung cấp bị treo, và mọi lần thử đã dùng hết trước khi nó trở lại'],
  error: ['a single error, and nobody tried again', 'chỉ một lỗi, và không ai thử lại'],
  limited: ['the token limit of the account was used up by repeated attempts', 'giới hạn token của tài khoản đã bị các lần thử lặp lại dùng hết'],
  refused: ['the cap for the day was reached', 'đã chạm trần chi tiêu của ngày'],
  steps: ['the step limit cut the case off before the agent had finished it', 'giới hạn số bước cắt ngang hồ sơ trước khi agent làm xong'],
};

function aboutLost(day: Day): LocalizedText {
  const { done } = billOf(day);
  const service = SERVICE_IDS.reduce((least, id) => (done[id] < done[least] ? id : least));
  const jobs = day.jobs.filter((job) => job.service === service);
  const lost = jobs.filter((job) => job.result !== 'done');
  const reasons = new Map<Exclude<Job['result'], 'done'>, number>();
  for (const { result } of lost) if (result !== 'done') reasons.set(result, (reasons.get(result) ?? 0) + 1);
  const [main] = [...reasons].sort((a, b) => b[1] - a[1])[0];
  return say(
    '{lost} of {all} tasks of {service} were never finished. The most frequent reason: {why}.',
    '{lost} trên {all} tác vụ của {service} không bao giờ xong. Lý do thường gặp nhất: {why}.',
    { lost: num(lost.length), all: num(jobs.length), service: SERVICES[service].name, why: { en: WHY[main][0], vi: WHY[main][1] } },
  );
}

function aboutLayers(day: Day): LocalizedText {
  const { job } = billOf(day).worst;
  if (!job) return say('', '');
  const calls = job.calls.filter(paid);
  const count = (key: 'delivery' | 'sdk' | 'gate') => new Set(calls.map((call) => call[key])).size;
  return say(
    'One task of {service}, started at {time}, paid for the same answer {n} times: up to {deliveries} deliveries from the queue, {sdk} attempts of the client library in each, and {gate} attempts at the gateway in each of those. The layers multiply, and a slow provider is enough to show it.',
    'Một tác vụ của {service}, bắt đầu lúc {time}, đã trả tiền cho cùng một câu trả lời {n} lần: tối đa {deliveries} lần giao từ hàng đợi, mỗi lần {sdk} lượt thử của thư viện client, mỗi lượt lại {gate} lần thử ở gateway. Các lớp nhân với nhau, và chỉ cần nhà cung cấp chậm đi là điều đó lộ ra.',
    { service: SERVICES[job.service].name, time: clock(job.at), n: timesPaid(job), deliveries: count('delivery'), sdk: count('sdk'), gate: count('gate') },
  );
}

function aboutWait(day: Day): LocalizedText {
  const { seconds, job } = billOf(day).chatWait;
  const attempts = job?.calls.length ?? 0;
  return say(
    'At {time} somebody in the chat waited {seconds} seconds, through {n} attempts of up to {timeout} seconds each. That is what the change of last night was meant to prevent.',
    'Lúc {time} có người trong chat phải chờ {seconds} giây, qua {n} lần thử, mỗi lần tới {timeout} giây. Thay đổi tối qua được làm ra chính là để tránh điều này.',
    { time: clock(job?.at ?? 0), seconds: num(seconds), n: attempts, timeout: day.config.timeout },
  );
}

/** One explanation for every goal the day missed, the most important first. */
export function explain(day: Day): LocalizedText[] {
  const bill = billOf(day);
  return [
    ...(bill.cost > LIMITS.cost ? [aboutBill(day)] : []),
    ...(SERVICE_IDS.some((id) => bill.done[id] < LIMITS.done) ? [aboutLost(day)] : []),
    ...(bill.contractsRight < LIMITS.right
      ? [
          say(
            'The small model reads contracts faster and cheaper, and {share} of its tables contain a wrong date or a missing duty. The lawyers would notice before the accountants do.',
            'Mô hình nhỏ đọc hợp đồng nhanh hơn và rẻ hơn, nhưng {share} số bảng của nó có ngày sai hoặc thiếu nghĩa vụ. Phòng pháp chế sẽ nhận ra trước phòng kế toán.',
            { share: percent(1 - bill.contractsRight) },
          ),
        ]
      : []),
    ...(bill.worst.paid > LIMITS.paid ? [aboutLayers(day)] : []),
    ...(bill.chatWait.seconds > LIMITS.wait ? [aboutWait(day)] : []),
  ];
}
