import { L, type LocalizedText } from '@techverse/i18n';
import type { Task } from '../../bench/task';
import { random } from '../../bench/random';
import { sample } from './engine/data';
import { Session, type Example, type Score, type TrainingSpec, type Vitals } from './engine/session';

/** Four networks that do not learn. Every examination and every treatment is a real training run. */

export type PatientId = 'flat' | 'loud' | 'deep' | 'mixed';
export const PATIENTS: readonly PatientId[] = ['flat', 'loud', 'deep', 'mixed'];

export type TreatmentId = 'init' | 'standardise' | 'relu' | 'labels' | 'slower' | 'faster' | 'wider' | 'longer';
export const TREATMENTS: readonly TreatmentId[] = ['slower', 'faster', 'longer', 'wider', 'init', 'standardise', 'relu', 'labels'];

const STEPS = 1500;
/** A patient is well when it gets this share of new points right. */
export const HEALTHY = 0.95;

interface Case {
  spec: TrainingSpec;
  /** The two raw columns as they arrive in the training script. */
  raw: { x: number; y: number; label: 0 | 1; truth: 0 | 1 }[];
  steps: number;
  standardised: boolean;
}

const SPEC: TrainingSpec = { inputs: 2, hidden: [6, 6], activation: 'tanh', init: 'scaled', seed: 3, optimizer: 'sgd', rate: 0.2, decay: 0, batch: 16 };

function caseOf(id: PatientId): Case {
  const points = sample('rings', 240, 0.05, 21);
  // The third patient's sensor reports the first column in other units.
  const raw = points.map(({ x, y, label }) => ({ x: id === 'loud' ? (x + 1) * 500 : x, y, label, truth: label }));
  if (id === 'mixed') {
    const order = random(5).shuffle(raw.map((row) => row.truth));
    raw.forEach((row, index) => { row.label = order[index]; });
  }
  const spec: TrainingSpec = id === 'flat' ? { ...SPEC, init: 'zero' } : id === 'deep' ? { ...SPEC, activation: 'sigmoid', hidden: [8, 8, 8, 8, 8, 8] } : SPEC;
  return { spec, raw, steps: STEPS, standardised: false };
}

function treat(patient: Case, id: TreatmentId): Case {
  const { spec } = patient;
  switch (id) {
    case 'init':
      return { ...patient, spec: { ...spec, init: 'scaled' } };
    case 'standardise':
      return { ...patient, standardised: true };
    case 'relu':
      return { ...patient, spec: { ...spec, activation: 'relu' } };
    case 'labels':
      return { ...patient, raw: patient.raw.map((row) => ({ ...row, label: row.truth })) };
    case 'slower':
      return { ...patient, spec: { ...spec, rate: spec.rate / 10 } };
    case 'faster':
      return { ...patient, spec: { ...spec, rate: spec.rate * 5 } };
    case 'wider':
      return { ...patient, spec: { ...spec, hidden: spec.hidden.map((size) => size * 2) } };
    case 'longer':
      return { ...patient, steps: patient.steps * 5 };
  }
}

export interface Column {
  name: string;
  mean: number;
  deviation: number;
}

export interface Findings {
  history: Session['history'];
  train: Score;
  test: Score;
  vitals: Vitals;
  /** The inputs as the network receives them. */
  columns: Column[];
  rows: { x: number; y: number; label: 0 | 1 }[];
}

const cache = new Map<string, Findings>();

/** Trains the patient, with or without one treatment, and examines it. */
export function examine(id: PatientId, treatment: TreatmentId | null = null): Findings {
  const key = `${id}/${treatment}`;
  const known = cache.get(key);
  if (known) return known;
  const patient = treatment ? treat(caseOf(id), treatment) : caseOf(id);
  // New points come from the same sensor, but nobody mixed up their labels.
  const fresh = sample('rings', 400, 0.05, 22).map(({ x, y, label }) => ({ x: id === 'loud' ? (x + 1) * 500 : x, y, label }));
  const column = (name: 'x' | 'y') => {
    const values = patient.raw.map((row) => row[name]);
    const mean = values.reduce((a, b) => a + b, 0) / values.length;
    return { name, mean, deviation: Math.sqrt(values.reduce((a, b) => a + (b - mean) ** 2, 0) / values.length) };
  };
  const [cx, cy] = [column('x'), column('y')];
  const scale = (value: number, { mean, deviation }: Column) => (patient.standardised ? (value - mean) / deviation : value);
  const example = ({ x, y, label }: { x: number; y: number; label: 0 | 1 }): Example => ({ input: [scale(x, cx), scale(y, cy)], label });
  const session = new Session(patient.spec, patient.raw.map(example), fresh.map(example)).run(patient.steps);
  const findings: Findings = {
    history: session.history,
    train: session.score(session.train),
    test: session.score(session.test),
    vitals: session.vitals(),
    columns: patient.standardised ? [{ name: 'x', mean: 0, deviation: 1 }, { name: 'y', mean: 0, deviation: 1 }] : [cx, cy],
    rows: patient.raw.slice(0, 8).map(({ x, y, label }) => ({ x, y, label })),
  };
  cache.set(key, findings);
  return findings;
}

export const cured = (id: PatientId, treatment: TreatmentId): boolean => examine(id, treatment).test.accuracy >= HEALTHY;

export interface Clinic {
  patient: PatientId;
  /** The last treatment each patient was given. */
  given: Partial<Record<PatientId, TreatmentId>>;
}

export const PATIENT_NAME: Record<PatientId, LocalizedText> = { flat: L('Patient 1', 'Bệnh nhân 1'), loud: L('Patient 2', 'Bệnh nhân 2'), deep: L('Patient 3', 'Bệnh nhân 3'), mixed: L('Patient 4', 'Bệnh nhân 4') };

export const REFERRAL: Record<PatientId, LocalizedText> = {
  flat: L('A colleague rewrote the model class “to make runs repeatable”. Since then the loss does not move at all.', 'Một đồng nghiệp viết lại lớp mô hình “để lần chạy nào cũng giống nhau”. Từ đó loss không nhúc nhích chút nào.'),
  loud: L('The same code that worked in the pilot, now fed by the machines in the new factory.', 'Vẫn đoạn mã đã chạy tốt ở bản thử nghiệm, giờ nhận dữ liệu từ máy móc của nhà máy mới.'),
  deep: L('Two layers worked, so the team built six “to be on the safe side”, in the style of a textbook from the nineties.', 'Hai lớp đã chạy tốt, nên cả nhóm dựng sáu lớp “cho chắc ăn”, theo kiểu một cuốn giáo trình thập niên chín mươi.'),
  mixed: L('The training table was joined again from two exports last night. The training loss creeps down, new points are hopeless.', 'Bảng huấn luyện vừa được ghép lại đêm qua từ hai bản xuất. Loss huấn luyện nhích xuống từng chút, còn điểm mới thì vô vọng.'),
};

export const TREATMENT: Record<TreatmentId, { name: LocalizedText; failed: LocalizedText }> = {
  slower: {
    name: L('Learning rate divided by 10', 'Chia learning rate cho 10'),
    failed: L('Smaller steps in the same direction. If the direction is missing or wrong, the network only gets nowhere more slowly.', 'Bước nhỏ hơn nhưng vẫn theo hướng cũ. Nếu hướng không có hoặc sai, mạng chỉ dậm chân tại chỗ chậm hơn mà thôi.'),
  },
  faster: {
    name: L('Learning rate times 5', 'Nhân learning rate với 5'),
    failed: L('A larger rate multiplies the gradient. Five times nothing is still nothing, and five times noise is more noise.', 'Learning rate lớn hơn sẽ nhân gradient lên. Năm lần số không vẫn là không, năm lần nhiễu là nhiều nhiễu hơn.'),
  },
  longer: {
    name: L('Train five times longer', 'Huấn luyện lâu gấp năm lần'),
    failed: L('The curve had already shown where it was going. Time helps a network that learns slowly, not one that receives no usable signal.', 'Đường cong vốn đã cho thấy nó đi về đâu. Thời gian giúp được một mạng học chậm, chứ không giúp được mạng không nhận tín hiệu nào dùng được.'),
  },
  wider: {
    name: L('Twice as many neurons', 'Tăng gấp đôi số nơ-ron'),
    failed: L('More neurons share the same trouble. Capacity was never the bottleneck: three neurons are enough for this data.', 'Thêm nơ-ron thì tất cả cùng chịu chung một vấn đề. Năng lực chưa bao giờ là chỗ nghẽn: ba nơ-ron đã đủ cho dữ liệu này.'),
  },
  init: {
    name: L('Random starting weights, scaled to the layer', 'Trọng số khởi đầu ngẫu nhiên, co giãn theo kích thước lớp'),
    failed: L('This patient already started from random weights of a sensible size. Look at the row “All neurons the same”.', 'Bệnh nhân này vốn đã khởi đầu bằng trọng số ngẫu nhiên có độ lớn hợp lý. Hãy xem dòng “Mọi nơ-ron giống hệt nhau”.'),
  },
  standardise: {
    name: L('Standardise the inputs: mean 0, deviation 1', 'Chuẩn hoá đầu vào: trung bình 0, độ lệch chuẩn 1'),
    failed: L('The two columns were already of similar, moderate size, so this changed very little.', 'Hai cột vốn đã có độ lớn vừa phải và gần bằng nhau, nên việc này hầu như không thay đổi gì.'),
  },
  relu: {
    name: L('ReLU instead of the present activation', 'Dùng ReLU thay cho hàm kích hoạt hiện tại'),
    failed: L('The activation was not what stopped the signal here. Compare the size of the gradient from the last layer to the first before and after.', 'Ở đây hàm kích hoạt không phải thứ chặn tín hiệu. Hãy so sánh độ lớn gradient từ lớp cuối về lớp đầu, trước và sau khi chữa.'),
  },
  labels: {
    name: L('Join the labels to the rows again, by key', 'Ghép lại nhãn vào từng dòng theo khoá'),
    failed: L('The labels had been attached to the right rows all along; the table is the same as before.', 'Nhãn vốn đã gắn đúng dòng từ đầu; bảng dữ liệu vẫn y như cũ.'),
  },
};

const heal: Record<PatientId, LocalizedText> = {
  flat: L('**Patient 1**: gets at least 95% of new points right.', '**Bệnh nhân 1**: đoán đúng ít nhất 95% điểm mới.'),
  loud: L('**Patient 2**: gets at least 95% of new points right.', '**Bệnh nhân 2**: đoán đúng ít nhất 95% điểm mới.'),
  deep: L('**Patient 3**: gets at least 95% of new points right.', '**Bệnh nhân 3**: đoán đúng ít nhất 95% điểm mới.'),
  mixed: L('**Patient 4**: gets at least 95% of new points right.', '**Bệnh nhân 4**: đoán đúng ít nhất 95% điểm mới.'),
};

const look: Record<PatientId, LocalizedText> = {
  flat: L('The gradient is exactly zero everywhere and all neurons of a layer say the same. What must differ between two neurons before they can learn different things?', 'Gradient đúng bằng không ở mọi nơi và mọi nơ-ron trong một lớp đều nói như nhau. Hai nơ-ron phải khác nhau ở điểm nào thì mới học được những điều khác nhau?'),
  loud: L('Read the two input columns. With weights around 1, what does `tanh` return for an input of 500, and how steep is it there?', 'Hãy đọc hai cột đầu vào. Với trọng số cỡ 1, `tanh` trả về gì khi đầu vào là 500, và ở đó nó dốc bao nhiêu?'),
  deep: L('Follow the gradient from the last layer back to the first. The slope of the sigmoid is at most 0.25, and it is multiplied in at every layer.', 'Theo dõi gradient từ lớp cuối ngược về lớp đầu. Độ dốc của sigmoid tối đa là 0,25, và nó được nhân vào ở từng lớp.'),
  mixed: L('Inside the network everything looks alive. In these data, points near the middle belong to class 0. Check a few rows of the table by hand.', 'Bên trong mạng mọi thứ trông đều sống động. Trong dữ liệu này, điểm gần tâm thuộc lớp 0. Hãy tự tay kiểm tra vài dòng của bảng.'),
};

export const clinicTask: Task<Clinic> = {
  id: 'clinic',
  scored: true,
  mode: 'state',
  start: () => ({ patient: 'flat', given: {} }),
  brief: L(
    'Four networks were sent to you because they do not learn. They all have the same easy job, telling an inner disc from the ring around it, and a healthy network of this size gets more than 95% of new points right.\n\nExamine each one: its loss curve, the gradients layer by layer, its neurons and its data. Then choose **one** treatment. The network is really trained again with it, and a treatment that does not cure costs points.',
    'Bốn mạng nơ-ron được gửi tới bạn vì không chịu học. Cả bốn đều có cùng một việc dễ là phân biệt đĩa tròn bên trong với vành khuyên bao quanh, và một mạng khoẻ mạnh cỡ này đoán đúng hơn 95% điểm mới.\n\nHãy khám từng ca: đường loss, gradient theo từng lớp, các nơ-ron và dữ liệu. Rồi chọn **một** cách chữa. Mạng sẽ thực sự được huấn luyện lại với cách đó, và cách chữa không khỏi sẽ bị trừ điểm.',
  ),
  goals: PATIENTS.map((id) => ({
    id,
    text: heal[id],
    hint: look[id],
    done: ({ given }: Clinic) => {
      const treatment = given[id];
      return treatment !== undefined && cured(id, treatment);
    },
  })),
  debrief: L(
    'Four causes, one habit: look before you turn a knob. **Equal starting weights** make all neurons of a layer copies of each other. **Raw units** push the activation to where it is flat. **Many sigmoid layers** multiply the gradient by a small number each time. **Mixed-up labels** leave the network healthy and the task meaningless.\n\nLearning rate, width and patience are the knobs everybody reaches for first. They cured none of the four. Before a long run, check that the loss starts at about 0.693 for two classes, that a tiny sample can be learned by heart, that gradients arrive at the first layer, and that ten rows of data make sense to a person.',
    'Bốn nguyên nhân, một thói quen: hãy nhìn trước khi vặn núm. **Trọng số khởi đầu bằng nhau** biến mọi nơ-ron trong một lớp thành bản sao của nhau. **Đơn vị đo thô** đẩy hàm kích hoạt tới vùng phẳng lì. **Nhiều lớp sigmoid** nhân gradient với một số nhỏ hết lần này tới lần khác. **Nhãn bị xáo trộn** thì mạng vẫn khoẻ, chỉ có bài toán là vô nghĩa.\n\nLearning rate, độ rộng và sự kiên nhẫn là những núm ai cũng với tới trước tiên. Chúng không chữa được ca nào trong bốn ca. Trước một lần huấn luyện dài, hãy kiểm tra rằng loss khởi đầu quanh 0,693 với hai lớp, rằng mạng học thuộc được một mẫu thật nhỏ, rằng gradient tới được lớp đầu tiên, và rằng mười dòng dữ liệu đọc lên có nghĩa với con người.',
  ),
};
