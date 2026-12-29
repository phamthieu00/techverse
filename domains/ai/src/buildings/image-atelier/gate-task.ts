import { L, type LocalizedText } from '@techverse/i18n';
import type { Keep, Task } from '../../bench';
import { say } from '../../text';
import { dayMean, examScore, FIRST_SETUP, FIRST_STEPS, isReady, newCandidate, NO_PHOTOS, PHOTO_BUDGET, photosNeeded, shareBlocked, SITUATIONS, STEPS, trainCandidate, trialDay, type Candidate, type Day, type ExamId, type Setup, type Situation } from './gate';

/** The challenge at the gate: what the learner found out, what they changed, and how the last day went. */

type WrongCause = 'streaks' | 'place' | 'threshold' | 'size';
export type Cause = WrongCause | 'light';

export interface Trial {
  setup: Setup;
  cameraNormalises: boolean;
  day: Day;
  /** What the chosen laboratory test says about the first model and about the one at the gate. */
  examFirst: number;
  examNew: number;
}

export interface GateState {
  /** The model that is in service. It is trained again when the bench opens, exactly as the team did it. */
  first: Candidate;
  setup: Setup;
  /** A switch in the camera's own software. */
  cameraNormalises: boolean;
  candidate: Candidate | null;
  /** The answer that stands, and wrong ones that were tried before. */
  answer: Cause | null;
  refuted: readonly WrongCause[];
  trial: Trial | null;
}

export const PASS = 0.9;
export const EXAM_STOPS = 0.7;
export const EXAM_GAP = 0.08;

export const SITUATION_NAME: Record<Situation, LocalizedText> = {
  'sun-clear': L('Sun, lane free', 'Nắng, lối trống'),
  'sun-blocked': L('Sun, lane blocked', 'Nắng, lối bị chắn'),
  'rain-clear': L('Rain, lane free', 'Mưa, lối trống'),
  'rain-blocked': L('Rain, lane blocked', 'Mưa, lối bị chắn'),
};

export const CAUSES: readonly { id: Cause; text: LocalizedText }[] = [
  { id: 'streaks', text: L('Streaks of rain, which look like obstacles to it', 'Các vệt mưa, vì với nó chúng trông giống vật cản') },
  { id: 'place', text: L('The place of the obstacle, because it learned only a few places', 'Vị trí của vật cản, vì nó chỉ học vài vị trí') },
  { id: 'light', text: L('How light or dark the whole picture is', 'Toàn bộ bức ảnh sáng hay tối') },
  { id: 'size', text: L('Large things only: it overlooks whatever is small', 'Chỉ những thứ lớn: nó bỏ sót mọi vật nhỏ') },
  { id: 'threshold', text: L('The right thing, but the alarm threshold is set too low', 'Đúng thứ cần nhìn, nhưng ngưỡng báo động đặt quá thấp') },
];

export const RIGHT_CAUSE = 'light';

const percent = (share: number) => `${Math.round(share * 100)}%`;

/** Why an answer does not hold, shown with numbers from the model in service. */
export function refute(cause: WrongCause, first: Candidate): LocalizedText {
  switch (cause) {
    case 'streaks':
      return say(
        'Take the streaks out of the 40 rainy pictures with a free lane and leave everything else: the model still calls {dry} of them blocked. The streaks are not what it reacts to.',
        'Hãy bỏ các vệt mưa khỏi 40 ảnh trời mưa có lối trống và giữ nguyên mọi thứ khác: mô hình vẫn báo {dry} trong số đó bị chắn. Thứ nó phản ứng không phải là vệt mưa.',
        { dry: percent(shareBlocked(first, 'rain-clear', { rain: false })) },
      );
    case 'place':
      return say(
        'The obstacles of the training photos stood all over the lane. And in rainy pictures with nothing in the lane at all, the model still says blocked in {share} of the cases. A place cannot explain that.',
        'Trong ảnh huấn luyện, vật cản đứng ở khắp nơi trên lối đi. Và với những ảnh trời mưa hoàn toàn không có gì trên lối, mô hình vẫn báo bị chắn trong {share} trường hợp. Vị trí không giải thích được điều đó.',
        { share: percent(shareBlocked(first, 'rain-clear', {})) },
      );
    case 'size':
      return say(
        'Then rainy pictures of an empty lane would pass. Instead {share} of them are called blocked, although there is nothing in them, large or small.',
        'Nếu vậy thì ảnh trời mưa với lối trống phải được cho qua. Thực tế {share} trong số đó bị báo là chắn, dù trong ảnh không có gì cả, lớn hay nhỏ.',
        { share: percent(shareBlocked(first, 'rain-clear', {})) },
      );
    case 'threshold':
      return L(
        'The model is not undecided: nearly all of its answers lie close to 0% or close to 100%. Wherever you put the threshold between them, the same pictures fall on the wrong side.',
        'Mô hình không hề lưỡng lự: gần như mọi câu trả lời của nó nằm sát 0% hoặc sát 100%. Đặt ngưỡng ở đâu giữa hai mức đó thì vẫn chính những bức ảnh ấy rơi vào phía sai.',
      );
  }
}

/** What a failed day shows. Follows from the settings and the four results alone. */
export function explainDay({ setup, cameraNormalises, day }: Trial): LocalizedText[] {
  const reasons: LocalizedText[] = [];
  if (setup.normalise !== cameraNormalises) {
    reasons.push(
      setup.normalise
        ? L('The model was trained on normalised pictures, but the camera hands it raw ones. It has never seen such numbers. Preparation is part of the model: training and camera have to do exactly the same.', 'Mô hình được huấn luyện trên ảnh đã chuẩn hoá, nhưng camera đưa cho nó ảnh thô. Nó chưa từng thấy những con số như vậy. Bước chuẩn bị ảnh là một phần của mô hình: lúc huấn luyện và ở camera phải làm y hệt nhau.')
        : L('The camera normalises every picture, but the model was trained on raw ones. It has never seen such numbers. Preparation is part of the model: training and camera have to do exactly the same.', 'Camera chuẩn hoá mọi bức ảnh, nhưng mô hình lại được huấn luyện trên ảnh thô. Nó chưa từng thấy những con số như vậy. Bước chuẩn bị ảnh là một phần của mô hình: lúc huấn luyện và ở camera phải làm y hệt nhau.'),
    );
  }
  if (day['sun-blocked'] < PASS) {
    reasons.push(L('In bright light it lets vehicles run into obstacles. Every obstacle in its training photos still stands in the dark, so bright goes with free.', 'Khi trời sáng, nó để xe lao vào vật cản. Mọi vật cản trong ảnh huấn luyện của nó vẫn nằm trong cảnh tối, nên sáng đi liền với trống.'));
  }
  if (day['rain-clear'] < PASS) {
    reasons.push(L('A free lane in the rain is still reported as blocked. Rain brings two things that a free lane never had in training: little light and streaks. Taking care of one of them is not enough.', 'Lối trống dưới mưa vẫn bị báo là chắn. Mưa mang tới hai thứ mà lối trống chưa bao giờ có khi huấn luyện: thiếu sáng và các vệt. Xử lý một trong hai là chưa đủ.'));
  }
  if (day['rain-blocked'] < PASS) {
    reasons.push(L('Obstacles in the rain are missed now. If most rainy photos in training show a free lane, rain itself becomes a sign for free: one shortcut has been replaced by another.', 'Giờ thì vật cản dưới mưa bị bỏ sót. Nếu phần lớn ảnh trời mưa khi huấn luyện là lối trống, thì chính cơn mưa trở thành dấu hiệu của lối trống: một lối tắt đã được thay bằng lối tắt khác.'));
  }
  return reasons;
}

export const passed = (day: Day): boolean => SITUATIONS.every((id) => day[id] >= PASS);

// --- What the learner can do ----------------------------------------------------------------

export function startGate(): GateState {
  return { first: newCandidate(FIRST_SETUP, FIRST_STEPS), setup: FIRST_SETUP, cameraNormalises: false, candidate: null, answer: null, refuted: [], trial: null };
}

/** One frame of training: first the model in service, later the learner's own. */
export function train(state: GateState, batches: number): GateState {
  if (!isReady(state.first)) return { ...state, first: trainCandidate(state.first, batches) };
  if (state.candidate && !isReady(state.candidate)) return { ...state, candidate: trainCandidate(state.candidate, batches) };
  return state;
}

export const isTraining = ({ first, candidate }: GateState): boolean => !isReady(first) || (candidate !== null && !isReady(candidate));

export function retrain(state: GateState): GateState {
  return photosNeeded(state.setup) > PHOTO_BUDGET ? state : { ...state, candidate: newCandidate(state.setup, STEPS) };
}

export function sendToGate(state: GateState): GateState {
  const { candidate, first, cameraNormalises } = state;
  if (!isReady(candidate) || !isReady(first)) return state;
  const { setup } = candidate;
  return {
    ...state,
    trial: { setup, cameraNormalises, day: trialDay(candidate, cameraNormalises), examFirst: examScore(first, setup.exam, false), examNew: examScore(candidate, setup.exam, cameraNormalises) },
  };
}

export function answerWith(state: GateState, cause: Cause): GateState {
  return { ...state, answer: cause, refuted: cause === RIGHT_CAUSE || state.refuted.includes(cause) ? state.refuted : [...state.refuted, cause] };
}

const examTells = (trial: Trial): boolean => trial.examFirst <= EXAM_STOPS && Math.abs(trial.examNew - dayMean(trial.day)) <= EXAM_GAP;

export const gateTask: Task<GateState> = {
  id: 'blind-in-the-rain',
  scored: true,
  mode: 'state',
  brief: L(
    'A camera at the gate of a depot decides whether the lane is free. If something is in the way, the gate stays shut. The team trained the model with 240 photos of its own, and it got **100%** of the held-back photos right.\n\nSince the first rainy week the drivers complain: **the gate stays shut although nothing is there**. The plan on the table is to train with more rain. Look at the pictures, test the model with scenes of your own, and find out what it really reacts to. Then repair it, with at most 120 new photos.',
    'Một camera ở cổng kho quyết định lối vào có trống hay không. Nếu có vật chắn, cổng sẽ đóng. Nhóm phát triển đã huấn luyện mô hình bằng 240 ảnh tự chụp, và nó đúng **100%** số ảnh giữ lại để kiểm tra.\n\nTừ tuần mưa đầu tiên, các tài xế phàn nàn: **cổng cứ đóng dù chẳng có gì ở đó**. Phương án đang được bàn là huấn luyện thêm với mưa. Hãy xem các bức ảnh, thử mô hình bằng cảnh do bạn dựng, và tìm xem nó thực sự phản ứng với điều gì. Sau đó sửa nó, với nhiều nhất 120 ảnh chụp mới.',
  ),
  start: startGate,
  goals: [
    {
      id: 'cause',
      text: L('Write down what the model in service really reacts to.', 'Ghi lại mô hình đang chạy thực sự phản ứng với điều gì.'),
      hint: L('Build one scene in the test corner and change only one thing at a time. Also ask what a sunny day looks like, although nobody complained about it.', 'Dựng một cảnh ở góc thử nghiệm và mỗi lần chỉ đổi đúng một thứ. Cũng nên hỏi xem ngày nắng thì thế nào, dù không ai phàn nàn về nó.'),
      done: ({ answer }) => answer === RIGHT_CAUSE,
    },
    {
      id: 'week',
      text: L('Pass a trial day at the gate: at least **90%** right in **each** of the four situations.', 'Vượt qua một ngày chạy thử ở cổng: đúng ít nhất **90%** trong **từng** tình huống trong bốn tình huống.'),
      hint: L('The model needs reasons to give up the shortcut: pictures in which light and lane no longer go together, and streaks that mean nothing. New photos, changed copies of old ones, or both. What you do to a picture in training, the camera has to do as well, unless it is meant as variety.', 'Mô hình cần có lý do để từ bỏ lối tắt: những ảnh mà ánh sáng và lối đi không còn đi liền với nhau, và những vệt mưa không mang ý nghĩa gì. Ảnh mới, bản biến đổi của ảnh cũ, hoặc cả hai. Điều bạn làm với ảnh khi huấn luyện thì camera cũng phải làm, trừ khi mục đích chỉ là tạo sự đa dạng.'),
      done: ({ trial }) => trial !== null && passed(trial.day),
    },
    {
      id: 'exam',
      text: L('Set up a laboratory test that would have warned the team: it gives the first model **70% or less**, and it predicts the trial day of the new model to within **8 points**.', 'Dựng một bài kiểm tra trong phòng thí nghiệm đủ sức cảnh báo nhóm từ đầu: nó chấm mô hình đầu tiên **từ 70% trở xuống**, và dự đoán kết quả ngày chạy thử của mô hình mới lệch không quá **8 điểm**.'),
      hint: L('Photos from the same two sessions carry the same shortcut, so they cannot reveal it. The test has to look like the place where the model will work, with all four situations.', 'Ảnh lấy từ đúng hai buổi chụp cũ mang theo cùng một lối tắt, nên không thể làm lộ nó. Bài kiểm tra phải giống nơi mô hình sẽ làm việc, đủ cả bốn tình huống.'),
      done: ({ trial }) => trial !== null && examTells(trial),
    },
  ],
  debrief: L(
    'The free lane was photographed at noon and the obstacles after work, so brightness alone separated the two classes, and the network took the easiest road to a low loss. This is a **shortcut**. Rain was only the messenger: it made the picture dark. The dangerous half of the fault was silent. On sunny days the model let vehicles run into obstacles, and nobody writes a complaint about a gate that opens.\n\nThe held-back photos came from the same two sessions, so they carried the same shortcut and confirmed it with 100%. A test set has to come from where the model will work, go through the same software, and be read situation by situation. The usual follow-up is a small set of such photos that every new model must pass before it is installed.',
    'Lối trống được chụp vào buổi trưa còn vật cản được chụp sau giờ làm, nên chỉ riêng độ sáng đã tách được hai lớp, và mạng đi con đường dễ nhất để có loss thấp. Đó là một **lối tắt** (shortcut). Mưa chỉ là người đưa tin: nó làm bức ảnh tối đi. Nửa nguy hiểm của lỗi thì im lặng. Vào ngày nắng, mô hình để xe lao vào vật cản, và chẳng ai viết đơn phàn nàn về một chiếc cổng chịu mở.\n\nSố ảnh giữ lại đến từ đúng hai buổi chụp đó, nên chúng mang cùng lối tắt và xác nhận nó với điểm 100%. Tập kiểm tra phải đến từ nơi mô hình sẽ làm việc, đi qua cùng phần mềm, và được đọc theo từng tình huống. Việc nên làm tiếp là giữ một bộ ảnh nhỏ như vậy mà mọi mô hình mới phải vượt qua trước khi được lắp đặt.',
  ),
};

// --- What survives a reload -----------------------------------------------------------------

const EXAMS: readonly ExamId[] = ['split', 'evening', 'gate'];
export const PLAN_STEP = 10;
export const PLAN_MOST = 80;

function setupFrom(raw: unknown): Setup | null {
  if (typeof raw !== 'object' || raw === null) return null;
  const { plan, brightness, streaks, normalise, exam } = raw as Record<string, unknown>;
  if (typeof plan !== 'object' || plan === null || typeof brightness !== 'boolean' || typeof streaks !== 'boolean' || typeof normalise !== 'boolean' || !EXAMS.includes(exam as ExamId)) return null;
  const counts = SITUATIONS.map((id) => (plan as Record<string, unknown>)[id]);
  if (!counts.every((count) => Number.isInteger(count) && (count as number) >= 0 && (count as number) <= PLAN_MOST)) return null;
  const setup: Setup = { plan: { ...NO_PHOTOS, ...Object.fromEntries(SITUATIONS.map((id, i) => [id, counts[i]])) }, brightness, streaks, normalise, exam: exam as ExamId };
  return photosNeeded(setup) <= PHOTO_BUDGET ? setup : null;
}

/** Notes and settings are kept. Models are trained again; the same settings give the same model. */
export const keepGate: Keep<GateState> = {
  pack: ({ setup, cameraNormalises, answer, refuted }) => ({ setup, cameraNormalises, answer, refuted }),
  unpack(raw) {
    if (typeof raw !== 'object' || raw === null) return null;
    const { setup, cameraNormalises, answer, refuted } = raw as Record<string, unknown>;
    const known = setupFrom(setup);
    if (!known || typeof cameraNormalises !== 'boolean') return null;
    const isCause = (value: unknown): value is Cause => CAUSES.some((cause) => cause.id === value);
    return { ...startGate(), setup: known, cameraNormalises, answer: isCause(answer) ? answer : null, refuted: Array.isArray(refuted) ? refuted.filter(isCause).filter((cause) => cause !== RIGHT_CAUSE) : [] };
  },
};
