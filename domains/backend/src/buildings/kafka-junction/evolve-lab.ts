import { L, same, type LocalizedText } from '@techverse/i18n';
import { traceBuilder, type LabCheckResult, type LabConfig, type LabDefinition, type StepInput, type Trace, type TraceBuilder } from '@techverse/lab-engine';
import { join, say } from '../../text';
import { terminal } from './kafka';
import { careless, incompatibility, LEVELS, printSchema, resolve, V1, V2, version3, type AvroType, type Level, type Problem, type Schema } from './schemas';

/** Lab: ship version 3 of an event schema without breaking a reader, old or new. */

type Order = 'producers' | 'together' | 'consumers';

interface Setup {
  cents: AvroType;
  currency: 'required' | 'default';
  channel: 'keep' | 'drop';
  level: Level;
  order: Order;
}

const INT_MAX = 2_147_483_647;
/** 30 million euros in cents. */
const LARGE = 3_000_000_000;
const TYPES: AvroType[] = ['int', 'long', 'string'];

function read(config: LabConfig): Setup {
  return {
    cents: TYPES.find((type) => type === config.cents) ?? 'int',
    currency: config.currency === 'default' ? 'default' : 'required',
    channel: config.channel === 'drop' ? 'drop' : 'keep',
    level: LEVELS.find((level) => level === config.level) ?? 'BACKWARD',
    order: config.order === 'consumers' ? 'consumers' : config.order === 'together' ? 'together' : 'producers',
  };
}

function stage(): TraceBuilder {
  return traceBuilder({
    id: 'backend-kafka-evolve-schema',
    title: L('Version 3 of the payment event', 'Phiên bản 3 của sự kiện thanh toán'),
    nodes: [
      { id: 'payments', kind: 'server', label: L('Payment service', 'Dịch vụ thanh toán'), caption: L('producer', 'producer'), position: { x: 0, y: 60 } },
      { id: 'registry', kind: 'service', label: L('Schema registry', 'Schema registry'), caption: 'payments-value', position: { x: 320, y: -60 } },
      { id: 'topic', kind: 'queue', label: same('payments'), caption: L('keeps everything since version 1', 'giữ mọi thứ từ phiên bản 1'), position: { x: 320, y: 120 } },
      { id: 'ledger', kind: 'server', label: L('Ledger', 'Sổ cái'), caption: L('reads live', 'đọc trực tiếp'), position: { x: 640, y: 40 } },
      { id: 'report', kind: 'server', label: L('New report', 'Báo cáo mới'), caption: L('reads from offset 0', 'đọc từ offset 0'), position: { x: 640, y: 200 } },
    ],
    links: [
      { id: 'register', a: 'payments', b: 'registry', label: 'HTTP' },
      { id: 'produce', a: 'payments', b: 'topic', label: 'produce' },
      { id: 'live', a: 'topic', b: 'ledger', label: 'fetch' },
      { id: 'replay', a: 'topic', b: 'report', label: 'fetch' },
    ],
  });
}

function explain(problem: Problem): LocalizedText {
  const vars = { f: problem.field, w: problem.writer, r: problem.reader };
  return problem.kind === 'missing-default'
    ? say('A reader with version {r} needs a value for {f}. Data of version {w} has none, and the schema names no default.', 'Bên đọc dùng phiên bản {r} cần một giá trị cho {f}. Dữ liệu phiên bản {w} không có, và schema không nêu giá trị mặc định.', vars)
    : say('A reader with version {r} cannot turn the {f} of version {w} into its own type.', 'Bên đọc dùng phiên bản {r} không đổi được {f} của phiên bản {w} sang kiểu của mình.', vars);
}

function register(t: TraceBuilder, schema: Schema, level: Level, earlier: Schema[]): Problem | undefined {
  const problem = incompatibility(level, schema, earlier);
  t.hop('payments', 'registry', {
    title: say('Register version {v}', 'Đăng ký phiên bản {v}', { v: schema.version }),
    detail: say('POST /subjects/payments-value/versions. The level of this subject is {l}.', 'POST /subjects/payments-value/versions. Mức tương thích của subject này là {l}.', { l: level }),
    state: [terminal(`schema-${schema.version}`, 'payments', say('Fields of version {v}', 'Các field của phiên bản {v}', { v: schema.version }), "jq -c '.fields[]' payment.avsc", printSchema(schema))],
  });
  t.hop('registry', 'payments', {
    status: problem ? 'error' : 'success',
    title: problem ? L('409, incompatible', '409, không tương thích') : L('200, registered', '200, đã đăng ký'),
    detail: problem ? explain(problem) : level === 'NONE' ? L('With NONE the registry stores whatever it is given, without comparing.', 'Với NONE, registry lưu bất cứ thứ gì được đưa, không so sánh.') : L('The comparison with the earlier versions found no problem.', 'Phép so sánh với các phiên bản trước không thấy vấn đề nào.'),
  });
  return problem;
}

function readStep(writer: Schema, reader: Schema): StepInput {
  const problem = resolve(writer, reader);
  const filled = reader.fields.filter((field) => field.default !== undefined && !writer.fields.some((other) => other.name === field.name));
  return {
    status: problem ? 'error' : 'success',
    title: say('Written with v{w}, read with v{r}', 'Ghi bằng v{w}, đọc bằng v{r}', { w: writer.version, r: reader.version }),
    detail: problem
      ? join(explain(problem), L('The consumer stops at this record and tries it again and again.', 'Consumer dừng ở record này và cứ thử lại mãi.'))
      : filled.length > 0
        ? say('Works. Missing fields are filled from the reader’s defaults: {f}.', 'Đọc được. Field còn thiếu được điền từ giá trị mặc định của bên đọc: {f}.', { f: filled.map((field) => `${field.name}=${field.default ?? ''}`).join(', ') })
        : L('Works. Fields the reader does not know are skipped.', 'Đọc được. Field nào bên đọc không biết thì được bỏ qua.'),
    ...(problem ? { state: [terminal('error', undefined, L('Consumer log', 'Log của consumer'), 'kubectl logs deploy/consumer --tail=1', [problem.error])] } : {}),
  };
}

const ORDER_TEXT: Record<Order, LocalizedText> = {
  producers: L('The payment service gets version 3 first. The ledger follows tomorrow.', 'Dịch vụ thanh toán nhận phiên bản 3 trước. Sổ cái theo sau vào ngày mai.'),
  together: L('Both services are rolled out at the same time, pod by pod. For some minutes every combination of old and new exists.', 'Cả hai dịch vụ được triển khai cùng lúc, từng pod một. Trong vài phút, mọi tổ hợp cũ và mới đều tồn tại.'),
  consumers: L('The ledger gets version 3 first. The payment service follows tomorrow.', 'Sổ cái nhận phiên bản 3 trước. Dịch vụ thanh toán theo sau vào ngày mai.'),
};

/** Which writer meets which reader while the deployment is under way. */
function meetings(order: Order, next: Schema): [Schema, Schema][] {
  if (order === 'consumers') return [[V2, next], [next, next]];
  return [[next, V2], [V2, next], [next, next]];
}

const CODES = { ok: 'evolved', refused: 'refused', broken: 'consumers-broken', incomplete: 'incomplete' };

function simulate(config: LabConfig): Trace {
  const setup = read(config);
  const next = version3(setup);
  const t = stage();
  t.phase(L('Registry', 'Registry'));
  const accepted = register(t, next, setup.level, [V1, V2]) === undefined;
  let liveErrors = 0;
  let replayErrors = 0;
  const large = setup.cents !== 'int';
  if (accepted) {
    t.phase(L('Deployment', 'Triển khai'));
    t.local('payments', { title: L('Deployment order', 'Thứ tự triển khai'), detail: ORDER_TEXT[setup.order] });
    for (const [writer, reader] of meetings(setup.order, next)) {
      if (resolve(writer, reader)) liveErrors += 1;
      t.hop('topic', 'ledger', readStep(writer, reader));
    }
    t.phase(L('A large payment', 'Một khoản thanh toán lớn'));
    t.hop('payments', 'topic', {
      status: large ? 'success' : 'error',
      title: same(`cents = ${LARGE}`),
      detail: large ? L('30 million euros fit into the field.', '30 triệu euro vừa với field này.') : say('An Avro int has 32 bits and ends at {m}. The producer cannot write this payment.', 'Kiểu int của Avro có 32 bit và dừng ở {m}. Producer không ghi được khoản thanh toán này.', { m: INT_MAX }),
    });
    t.phase(L('Replay', 'Đọc lại từ đầu'));
    for (const writer of [V1, V2, next]) {
      if (resolve(writer, next)) replayErrors += 1;
      t.hop('topic', 'report', readStep(writer, next));
    }
  }
  const current = accepted ? next : V2;
  t.phase(L('One month later', 'Một tháng sau'));
  const guarded = register(t, careless(current), setup.level, accepted ? [V1, V2, next] : [V1, V2]) !== undefined;
  const live = accepted && liveErrors === 0;
  const replay = accepted && replayErrors === 0;
  const ok = live && replay && large && guarded;
  const summary = accepted
    ? say('Version 3 is out. Failed reads during the deployment: {l}, during the replay: {r}. The large payment {p}, and the careless version 4 was {g}.', 'Phiên bản 3 đã ra. Số lượt đọc lỗi khi triển khai: {l}, khi đọc lại: {r}. Khoản thanh toán lớn {p}, và phiên bản 4 cẩu thả đã {g}.', {
        l: liveErrors,
        r: replayErrors,
        p: large ? L('got through', 'đi qua được') : L('failed', 'bị lỗi'),
        g: guarded ? L('refused', 'bị từ chối') : L('accepted', 'được chấp nhận'),
      })
    : L('The registry refused version 3, so nothing was deployed. That is safe, but the currency is still missing.', 'Registry từ chối phiên bản 3 nên không có gì được triển khai. Như vậy là an toàn, nhưng vẫn chưa có loại tiền.');
  t.phase(L('Result', 'Kết quả'));
  t.local('registry', { status: ok ? 'success' : 'error', title: L('Balance', 'Tổng kết'), detail: summary });
  return t.build({ ok, code: ok ? CODES.ok : !accepted ? CODES.refused : live && replay ? CODES.incomplete : CODES.broken, summary }, { accepted, live, replay, large: accepted && large, guarded, liveErrors, replayErrors });
}

export const evolveLab: LabDefinition = {
  driver: 'frontend-simulation',
  goal: L(
    'Version 3 with a currency is live, amounts above 21 million euros get through, no consumer fails at any moment, a new consumer can read the topic from the start, and the registry refuses next month’s mistake.',
    'Phiên bản 3 có loại tiền đã chạy, số tiền trên 21 triệu euro đi qua được, không consumer nào lỗi ở bất kỳ thời điểm nào, một consumer mới đọc được topic từ đầu, và registry từ chối sai lầm của tháng sau.',
  ),
  brief: L(
    'The topic `payments` holds Avro records and is never cleaned up. Version 1 of the schema had `payment_id` and `cents` (an int). Version 2 added `channel` with the default `web`. Now a customer wants to pay in dollars, and another one 30 million euros at once. Decide what version 3 looks like, how strictly the registry compares, and who is deployed first. Every run registers version 3, deploys it, reads the topic from the start with a new consumer, and then sends the registry a careless version 4 that removes the default of `channel`.',
    'Topic `payments` chứa các record Avro và không bao giờ bị dọn. Phiên bản 1 của schema có `payment_id` và `cents` (kiểu int). Phiên bản 2 thêm `channel` với giá trị mặc định `web`. Giờ có một khách muốn trả bằng đô la, và một khách khác muốn trả 30 triệu euro một lần. Hãy quyết định phiên bản 3 trông ra sao, registry so sánh chặt tới đâu, và bên nào được triển khai trước. Mỗi lần chạy sẽ đăng ký phiên bản 3, triển khai nó, đọc topic từ đầu bằng một consumer mới, rồi gửi cho registry một phiên bản 4 cẩu thả đã bỏ giá trị mặc định của `channel`.',
  ),
  params: [
    { id: 'currency', kind: 'select', label: L('New field currency', 'Field mới currency'), options: [{ value: 'required', label: L('string, no default', 'string, không có mặc định') }, { value: 'default', label: L('string, default "EUR"', 'string, mặc định "EUR"') }], default: 'required' },
    { id: 'cents', kind: 'select', label: L('Type of cents', 'Kiểu của cents'), options: TYPES.map((value) => ({ value, label: same(value) })), default: 'int' },
    { id: 'channel', kind: 'select', label: L('Default of channel', 'Giá trị mặc định của channel'), options: [{ value: 'keep', label: L('keep "web"', 'giữ "web"') }, { value: 'drop', label: L('remove it, all producers send the field now', 'bỏ đi, giờ mọi producer đều gửi field này') }], default: 'drop' },
    { id: 'level', kind: 'select', label: L('Compatibility level of the subject', 'Mức tương thích của subject'), options: LEVELS.map((value) => ({ value, label: same(value) })), default: 'BACKWARD' },
    { id: 'order', kind: 'select', label: L('Deployment order', 'Thứ tự triển khai'), options: [{ value: 'producers', label: L('producers first', 'producer trước') }, { value: 'together', label: L('everything at once', 'tất cả cùng lúc') }, { value: 'consumers', label: L('consumers first', 'consumer trước') }], default: 'producers' },
  ],
  simulate,
  evaluate(trace): LabCheckResult[] {
    const facts = trace.facts ?? {};
    return [
      { id: 'accepted', label: L('The registry accepts version 3', 'Registry chấp nhận phiên bản 3'), passed: facts.accepted === true },
      { id: 'live', label: L('The ledger reads every record during the deployment', 'Sổ cái đọc được mọi record trong lúc triển khai'), passed: facts.live === true, detail: say('{n} failed combinations', '{n} tổ hợp bị lỗi', { n: Number(facts.liveErrors ?? 0) }) },
      { id: 'replay', label: L('A new consumer reads the topic from the start', 'Consumer mới đọc được topic từ đầu'), passed: facts.replay === true, detail: say('{n} unreadable versions', '{n} phiên bản không đọc được', { n: Number(facts.replayErrors ?? 0) }) },
      { id: 'large', label: L('A payment of 30 million euros gets through', 'Khoản thanh toán 30 triệu euro đi qua được'), passed: facts.large === true },
      { id: 'guarded', label: L('The registry refuses the careless version 4', 'Registry từ chối phiên bản 4 cẩu thả'), passed: facts.guarded === true },
    ];
  },
};
