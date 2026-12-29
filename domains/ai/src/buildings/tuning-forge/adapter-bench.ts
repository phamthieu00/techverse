import { L } from '@techverse/i18n';
import type { Task } from '../../bench/task';
import { judge, trainable, Tuning, type TuningSpec } from './engine/adapter';

/** The lab in which a finished router is taught the desk numbers of a new house. */

export interface AdapterBench {
  spec: TuningSpec;
  tuning: Tuning;
  /** How strongly the trained correction is added when tickets are answered: 0 is the base model. */
  strength: number;
  /** The tuning learns in place; a new version tells React and the goals to look again. */
  version: number;
}

export const begin = (spec: TuningSpec): AdapterBench => ({ spec, tuning: new Tuning(spec), strength: 1, version: 0 });

/** What the model gets right as it is being served now. */
export const served = ({ spec, tuning, strength }: AdapterBench) => judge(tuning.at(strength), spec.swaps);

const FIRST: TuningSpec = { method: 'lora', rank: 1, swaps: 1, replay: 0 };

const trained = (spec: TuningSpec, steps: number, strength = 1): AdapterBench => {
  const bench = begin(spec);
  bench.tuning.run(steps);
  return { ...bench, strength, version: 1 };
};

/** Good enough for the house; the base model reaches 90% on its own plan. */
const HOUSE_OK = 0.88;
const RARE_OK = 0.84;

export const adapterTask: Task<AdapterBench> = {
  id: 'adapter-bench',
  scored: false,
  mode: 'steps',
  start: () => begin(FIRST),
  brief: L(
    'A base model sends support tickets to twelve desks. It is one matrix: a row for each desk, a column for each phrase, 576 numbers. A new customer numbers the desks differently and has exchanged some of them in pairs. 400 example tickets show how.\n\nThe examples cover desks 1 to 8. Safety, legal, privacy and press do not occur in them, and nobody has noticed. Everything here is really trained, in your browser.',
    'Một mô hình gốc chuyển ticket hỗ trợ tới mười hai bàn. Nó là một ma trận: mỗi bàn một hàng, mỗi cụm từ một cột, tổng cộng 576 con số. Một khách hàng mới đánh số bàn khác đi và đã đổi chỗ vài bàn theo từng cặp. 400 ticket mẫu cho thấy đổi thế nào.\n\nCác ví dụ chỉ có bàn 1 đến 8. An toàn, pháp lý, dữ liệu cá nhân và báo chí không xuất hiện, và chưa ai để ý. Mọi thứ ở đây được huấn luyện thật, ngay trong trình duyệt của bạn.',
  ),
  goals: [
    {
      id: 'one-pair',
      text: L('**One exchanged pair**, LoRA with **rank 1**: get 88% of the house tickets right.', '**Một cặp đổi chỗ**, LoRA với **rank 1**: xử lý đúng 88% ticket của khách hàng.'),
      hint: L('The bench starts with these settings. Press **Train** and look at the picture of the change: which two rows light up, and how do they relate?', 'Bàn thí nghiệm mở ra với đúng các thiết lập này. Bấm **Huấn luyện** rồi nhìn bức tranh của phần thay đổi: hai hàng nào sáng lên, và chúng liên quan với nhau thế nào?'),
      done: (bench) => bench.spec.swaps === 1 && bench.spec.method === 'lora' && bench.spec.rank === 1 && served(bench).house >= HOUSE_OK,
      show: () => trained(FIRST, 100),
    },
    {
      id: 'wall',
      text: L('Now **four exchanged pairs**, still **rank 1**. Train for 200 steps and see it stay below 50%.', 'Bây giờ **bốn cặp đổi chỗ**, vẫn **rank 1**. Huấn luyện 200 bước và xem nó mắc kẹt dưới 50%.'),
      hint: L('With rank 1 every row of the change is a multiple of one single row. More steps do not alter that.', 'Với rank 1, mọi hàng của phần thay đổi đều là bội số của cùng một hàng. Thêm bước cũng không đổi được điều đó.'),
      done: (bench) => bench.spec.swaps === 4 && bench.spec.method === 'lora' && bench.spec.rank === 1 && bench.strength === 1 && bench.tuning.step >= 200 && served(bench).house < 0.5,
      show: () => trained({ ...FIRST, swaps: 4 }, 200),
    },
    {
      id: 'enough',
      text: L('Still four pairs: reach 88% on the house tickets with **at most 240 trained numbers**.', 'Vẫn bốn cặp: đạt 88% ticket của khách hàng với **tối đa 240 con số được huấn luyện**.'),
      hint: L('One exchanged pair needed one independent direction. How many do four pairs need?', 'Một cặp đổi chỗ cần một hướng độc lập. Bốn cặp thì cần mấy hướng?'),
      done: (bench) => bench.spec.swaps === 4 && trainable(bench.spec) <= 240 && served(bench).house >= HOUSE_OK,
      show: () => trained({ ...FIRST, swaps: 4, rank: 4 }, 60),
    },
    {
      id: 'forget',
      text: L('Change **all weights**, four pairs, no old examples, 300 steps. Watch the desks that no example mentions fall below 55%.', 'Thay đổi **toàn bộ trọng số**, bốn cặp, không trộn ví dụ cũ, 300 bước. Theo dõi những bàn không có trong ví dụ rơi xuống dưới 55%.'),
      hint: L('Choose **All weights** and leave the share of old examples at 0. The house curve looks excellent the whole time; read the other one.', 'Chọn **Toàn bộ trọng số** và để tỷ lệ ví dụ cũ ở 0. Đường của khách hàng lúc nào trông cũng tuyệt vời; hãy đọc đường còn lại.'),
      done: (bench) => bench.spec.swaps === 4 && bench.spec.method === 'full' && bench.spec.replay === 0 && bench.tuning.step >= 300 && served(bench).rare < 0.55,
      show: () => trained({ ...FIRST, swaps: 4, method: 'full' }, 300),
    },
    {
      id: 'keep',
      text: L('Four pairs, at least 200 steps, and both hold: 88% of the house tickets **and** 84% on the desks without examples.', 'Bốn cặp, ít nhất 200 bước, và giữ được cả hai: đúng 88% ticket của khách hàng **và** 84% ở những bàn không có ví dụ.'),
      hint: L('The model forgets what it no longer sees. Part of every batch can come from the old examples.', 'Mô hình quên đi những gì nó không còn thấy. Một phần của mỗi batch có thể lấy từ ví dụ cũ.'),
      done: (bench) => {
        if (bench.spec.swaps !== 4 || bench.tuning.step < 200) return false;
        const { house, rare } = served(bench);
        return house >= HOUSE_OK && rare >= RARE_OK;
      },
      show: () => trained({ ...FIRST, swaps: 4, method: 'full', replay: 0.5 }, 200),
    },
    {
      id: 'undo',
      text: L('Another customer uses the standard plan. Load an adapter, train it for 40 steps or more on four pairs, and then, **without further training**, get 88% on the standard plan.', 'Một khách hàng khác dùng sơ đồ chuẩn. Nạp một adapter, huấn luyện nó ít nhất 40 bước trên bốn cặp, rồi **không huấn luyện thêm**, đạt 88% trên sơ đồ chuẩn.'),
      hint: L('With LoRA the base model has never been touched. The adapter is only added, and it can be added fully, partly, or not at all.', 'Với LoRA, mô hình gốc chưa hề bị đụng tới. Adapter chỉ được cộng thêm vào, và có thể cộng trọn vẹn, một phần, hoặc không cộng chút nào.'),
      done: (bench) => bench.spec.method === 'lora' && bench.spec.swaps === 4 && bench.tuning.step >= 40 && served(bench).standard >= 0.88,
      show: () => trained({ ...FIRST, swaps: 4, rank: 4 }, 60, 0),
    },
  ],
  debrief: L(
    'The **rank** is the number of independent things a correction can change. One exchanged pair needs one, four pairs need four. Below that, training longer does not help. Above it, you pay for numbers that are free to learn noise.\n\n**Forgetting** does not show in the score for the new task. It hits what the examples leave out, and here those were the tickets about burning lamps and lawyers. Old examples in the mix prevent most of it, for full tuning and for adapters alike.\n\nAn adapter leaves the base model as it was. That is why one base can serve many customers, each with a small file of its own.',
    '**Rank** là số điều độc lập mà phần hiệu chỉnh có thể thay đổi. Một cặp đổi chỗ cần một, bốn cặp cần bốn. Thấp hơn mức đó thì huấn luyện lâu hơn cũng vô ích. Cao hơn thì bạn trả tiền cho những con số được tự do học nhiễu.\n\n**Việc quên** không hiện ra trong điểm của nhiệm vụ mới. Nó đánh vào những gì ví dụ bỏ sót, và ở đây đó là các ticket về đèn có mùi khét và về luật sư. Trộn thêm ví dụ cũ ngăn được phần lớn chuyện này, dù thay đổi toàn bộ trọng số hay dùng adapter.\n\nAdapter để nguyên mô hình gốc. Nhờ vậy một mô hình gốc phục vụ được nhiều khách hàng, mỗi bên một file nhỏ của riêng mình.',
  ),
};
