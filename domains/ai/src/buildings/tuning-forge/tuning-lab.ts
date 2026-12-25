import { L } from '@techverse/i18n';
import type { LabCheckResult, LabConfig, LabDefinition, Trace } from '@techverse/lab-engine';
import { num, say } from '../../text';
import { pct } from '../eval-range/format';
import { ACTIVATIONS_GB, COPIES, forgeStage, loraParameters, memoryGb, MINUTES, PROMPTED, tune, WRONG, type Method, type Run } from './tuning';

/** Lab: plan a fine-tuning run. Quality, honest numbers, memory and human hours pull in different directions. */

export const TARGET = 0.88;
export const GAP_LIMIT = 0.02;
export const FORGET_LIMIT = 0.01;
export const MEMORY_LIMIT = 24;
export const HOURS_LIMIT = 60;

const oneOf = <T extends string>(value: unknown, options: readonly T[], fallback: T): T => options.find((option) => option === value) ?? fallback;
const within = (value: unknown, min: number, max: number, fallback: number) => (typeof value === 'number' ? Math.min(max, Math.max(min, Math.round(value))) : fallback);
const local = (value: number, digits = 1) => ({ en: pct(value, digits), vi: pct(value, digits).replace('.', ',') });

function read(config: LabConfig): Run {
  return {
    method: oneOf<Method>(config.method, ['full', 'lora', 'qlora'], 'full'),
    rank: within(config.rank, 2, 128, 64),
    source: oneOf<Run['source']>(config.source, ['logs', 'curated'], 'logs'),
    examples: within(config.examples, 100, 5000, 5000),
    split: oneOf<Run['split']>(config.split, ['random', 'grouped'], 'random'),
    epochs: within(config.epochs, 1, 10, 3),
  };
}

export const tuningLab: LabDefinition = {
  driver: 'frontend-simulation',
  goal: say(
    'Reach at least {t} on customers the model has never seen, with a validation score that is off by at most {g} points, at most {f} point lost on general questions, {m} GB of GPU memory and {h} hours of human work.',
    'Đạt ít nhất {t} trên những khách mà mô hình chưa từng thấy, với điểm validation lệch tối đa {g} điểm, mất tối đa {f} điểm ở câu hỏi chung, {m} GB bộ nhớ GPU và {h} giờ công của con người.',
    { t: pct(TARGET, 0), g: GAP_LIMIT * 100, f: FORGET_LIMIT * 100, m: MEMORY_LIMIT, h: HOURS_LIMIT },
  ),
  brief: say(
    'The support team of `shop.example` wants every ticket summarised in a house style with one of 40 internal categories. A 7-billion-parameter model with a carefully written prompt gets {p} right. The team has one GPU with {m} GB. Old tickets are plentiful, but {w} of the logged summaries are wrong or sloppy; a curated example is written and checked by a person in {c} minutes. Many tickets of one customer are nearly the same, so a random split leaves {d} of the validation set with a near copy in training. **The memory is calculated from the size of the model, plus an assumed {a} GB for activations. The learning curves are invented; they have the usual shape, not values you can transfer.**',
    'Nhóm hỗ trợ của `shop.example` muốn mọi ticket được tóm tắt theo văn phong nội bộ, kèm một trong 40 danh mục nội bộ. Một mô hình 7 tỷ tham số với prompt viết kỹ làm đúng {p}. Nhóm có một GPU {m} GB. Ticket cũ thì nhiều, nhưng {w} số bản tóm tắt trong log là sai hoặc cẩu thả; một ví dụ được tuyển chọn do người viết và kiểm tra tốn {c} phút. Nhiều ticket của cùng một khách gần như giống nhau, nên chia ngẫu nhiên khiến {d} bộ validation có một bản gần trùng trong tập huấn luyện. **Bộ nhớ được tính từ kích thước mô hình, cộng {a} GB giả định cho activation. Các đường học được đặt ra; chúng có hình dạng thường gặp, không phải giá trị có thể đem dùng nơi khác.**',
    { p: pct(PROMPTED, 0), m: MEMORY_LIMIT, w: pct(WRONG.logs, 0), c: MINUTES.curated, d: pct(COPIES, 0), a: ACTIVATIONS_GB },
  ),
  params: [
    {
      id: 'method',
      kind: 'select',
      label: L('What is trained', 'Huấn luyện phần nào'),
      options: [
        { value: 'full', label: L('all weights', 'toàn bộ trọng số') },
        { value: 'lora', label: L('LoRA adapter, base model in 16 bits', 'adapter LoRA, mô hình gốc ở 16 bit') },
        { value: 'qlora', label: L('LoRA adapter, base model in 4 bits (QLoRA)', 'adapter LoRA, mô hình gốc ở 4 bit (QLoRA)') },
      ],
      default: 'full',
    },
    { id: 'rank', kind: 'number', label: L('Rank of the adapter', 'Rank của adapter'), help: L('Has no effect when all weights are trained.', 'Không có tác dụng khi huấn luyện toàn bộ trọng số.'), min: 2, max: 128, step: 2, default: 64 },
    {
      id: 'source',
      kind: 'select',
      label: L('Where the examples come from', 'Ví dụ lấy từ đâu'),
      options: [
        { value: 'logs', label: L('old tickets, as logged', 'ticket cũ, nguyên như trong log') },
        { value: 'curated', label: L('answers written and checked by people', 'câu trả lời do người viết và kiểm tra') },
      ],
      default: 'logs',
    },
    { id: 'examples', kind: 'number', label: L('Number of examples', 'Số ví dụ'), min: 100, max: 5000, step: 100, default: 5000 },
    {
      id: 'split',
      kind: 'select',
      label: L('How the validation set is split off', 'Cách tách bộ validation'),
      options: [
        { value: 'random', label: L('random tickets', 'ticket ngẫu nhiên') },
        { value: 'grouped', label: L('whole customers, near copies removed', 'trọn từng khách hàng, đã bỏ bản gần trùng') },
      ],
      default: 'random',
    },
    { id: 'epochs', kind: 'number', label: L('Passes over the data (epochs)', 'Số lượt qua dữ liệu (epoch)'), min: 1, max: 10, step: 1, default: 3 },
  ],
  simulate(config): Trace {
    const run = read(config);
    const result = tune(run);
    const memory = memoryGb(run.method, run.rank);
    const gap = result.measured - result.truth;
    const ok = result.truth >= TARGET && gap <= GAP_LIMIT && result.forgotten <= FORGET_LIMIT && memory.total <= MEMORY_LIMIT && result.hours <= HOURS_LIMIT;
    const t = forgeStage('ai-tuning-lab', L('One training plan', 'Một kế hoạch huấn luyện'), ['data', 'train', 'base', 'tuned', 'exam']);

    t.phase(L('Data', 'Dữ liệu'));
    t.local('data', { status: result.hours <= HOURS_LIMIT ? 'info' : 'error', title: say('{n} examples, {h} hours of work', '{n} ví dụ, {h} giờ công', { n: num(run.examples), h: num(result.hours) }), detail: run.source === 'logs' ? say('About {w} of them teach something wrong, and the model learns that just as eagerly.', 'Khoảng {w} trong số đó dạy điều sai, và mô hình cũng học chúng hăng hái y như vậy.', { w: num(run.examples * WRONG.logs) }) : L('Each answer was written the way the team wants it.', 'Mỗi câu trả lời được viết đúng như nhóm mong muốn.') });
    t.hop('data', 'exam', { status: run.split === 'grouped' ? 'success' : 'error', title: run.split === 'grouped' ? L('Validation: customers that training never sees', 'Validation: những khách mà huấn luyện không bao giờ thấy') : L('Validation: random tickets', 'Validation: ticket ngẫu nhiên'), detail: run.split === 'grouped' ? L('A good score has to come from understanding the task.', 'Điểm tốt buộc phải tới từ việc hiểu bài toán.') : say('{c} of them have a near copy in the training set.', '{c} trong số đó có một bản gần trùng trong tập huấn luyện.', { c: pct(COPIES, 0) }) });
    t.phase(L('Training', 'Huấn luyện'));
    t.hop('train', 'base', {
      status: memory.total <= MEMORY_LIMIT ? 'success' : 'error',
      title: say('{g} GB of GPU memory', '{g} GB bộ nhớ GPU', { g: num(memory.total, 1) }),
      detail: run.method === 'full' ? L('Every weight needs a gradient and two running averages next to it. That does not fit on this card.', 'Mỗi trọng số cần thêm một gradient và hai giá trị trung bình động bên cạnh. Từng ấy không vừa card này.') : say('{n} million numbers are trained. The other 7 billion are frozen and only read.', 'Huấn luyện {n} triệu con số. 7 tỷ con số còn lại được đóng băng và chỉ để đọc.', { n: num(loraParameters(run.rank) / 1e6) }),
      state: [{ id: 'memory', nodeId: 'base', title: L('Memory', 'Bộ nhớ'), rows: [{ label: L('frozen weights', 'trọng số đóng băng'), value: `${memory.frozen.toFixed(1)} GB` }, { label: L('trained, with gradient and optimizer', 'phần huấn luyện, kèm gradient và optimizer'), value: `${memory.trained.toFixed(1)} GB` }, { label: L('activations (assumed)', 'activation (giả định)'), value: `${ACTIVATIONS_GB.toFixed(1)} GB` }] }],
    });
    t.hop('train', 'tuned', { status: result.onTraining - result.truth > 0.12 ? 'error' : 'info', title: say('After {e} epochs: {s} on the training data', 'Sau {e} epoch: {s} trên dữ liệu huấn luyện', { e: run.epochs, s: local(result.onTraining) }), detail: L('This number only says how well the examples were memorised.', 'Con số này chỉ nói các ví dụ đã được thuộc lòng tới mức nào.') });
    t.phase(L('Evaluation', 'Đánh giá'));
    t.hop('tuned', 'exam', { status: gap <= GAP_LIMIT ? 'success' : 'error', title: say('Validation reports {m}', 'Validation báo {m}', { m: local(result.measured) }), detail: gap <= GAP_LIMIT ? L('It agrees with what new customers will see.', 'Nó khớp với những gì khách mới sẽ gặp.') : say('New customers get {t}. The difference was memory, not skill.', 'Khách mới chỉ nhận được {t}. Phần chênh là trí nhớ, không phải kỹ năng.', { t: local(result.truth) }) });
    t.hop('tuned', 'exam', { status: result.truth >= TARGET ? 'success' : 'error', title: say('New customers: {t}, prompt alone: {p}', 'Khách mới: {t}, chỉ dùng prompt: {p}', { t: local(result.truth), p: local(PROMPTED) }), detail: result.truth < PROMPTED ? L('All the work, and worse than before.', 'Tốn bao công sức, và kém hơn trước.') : L('The prompt is the opponent that counts. Beating the bare model proves nothing.', 'Đối thủ đáng kể là prompt. Thắng mô hình trần không chứng minh được gì.') });
    t.hop('tuned', 'exam', { status: result.forgotten <= FORGET_LIMIT ? 'success' : 'error', title: say('General questions: {f} points lost', 'Câu hỏi chung: mất {f} điểm', { f: num(result.forgotten * 100, 1) }), detail: L('Questions that have nothing to do with tickets, asked before and after.', 'Những câu hỏi không liên quan tới ticket, hỏi trước và sau.') });
    t.phase(undefined);
    return t.build(
      { ok, code: ok ? 'worth-it' : result.truth < TARGET ? 'too-weak' : gap > GAP_LIMIT ? 'fooled' : 'too-dear', summary: ok ? say('{t} on new customers, honestly measured, in {h} hours and {g} GB.', '{t} trên khách mới, được đo trung thực, trong {h} giờ và {g} GB.', { t: local(result.truth), h: num(result.hours), g: num(memory.total, 1) }) : say('{t} on new customers, {m} reported, {h} hours, {g} GB.', '{t} trên khách mới, báo cáo ghi {m}, {h} giờ, {g} GB.', { t: local(result.truth), m: local(result.measured), h: num(result.hours), g: num(memory.total, 1) }) },
      { truth: result.truth, gap, forgotten: result.forgotten, memory: memory.total, hours: result.hours },
    );
  },
  evaluate(trace): LabCheckResult[] {
    const n = (key: string) => Number(trace.facts?.[key] ?? Number.NaN);
    return [
      { id: 'quality', label: say('At least {t} on new customers', 'Ít nhất {t} trên khách mới', { t: pct(TARGET, 0) }), passed: n('truth') >= TARGET, detail: say('reached: {v}', 'đạt: {v}', { v: local(n('truth')) }) },
      { id: 'honest', label: say('Validation within {g} points of the truth', 'Validation lệch không quá {g} điểm', { g: GAP_LIMIT * 100 }), passed: n('gap') <= GAP_LIMIT, detail: say('off by: {v}', 'lệch: {v}', { v: num(n('gap') * 100, 1) }) },
      { id: 'general', label: say('At most {f} point lost on general questions', 'Mất tối đa {f} điểm ở câu hỏi chung', { f: FORGET_LIMIT * 100 }), passed: n('forgotten') <= FORGET_LIMIT, detail: say('lost: {v}', 'mất: {v}', { v: num(n('forgotten') * 100, 1) }) },
      { id: 'memory', label: say('Fits into {m} GB', 'Vừa trong {m} GB', { m: MEMORY_LIMIT }), passed: n('memory') <= MEMORY_LIMIT, detail: say('needed: {v} GB', 'cần: {v} GB', { v: num(n('memory'), 1) }) },
      { id: 'hours', label: say('At most {h} hours of human work', 'Tối đa {h} giờ công', { h: HOURS_LIMIT }), passed: n('hours') <= HOURS_LIMIT, detail: say('needed: {v}', 'cần: {v}', { v: num(n('hours')) }) },
    ];
  },
};
