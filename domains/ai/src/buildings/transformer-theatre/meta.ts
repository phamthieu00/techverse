import type { Building } from '@techverse/domain-contracts';
import { L } from '@techverse/i18n';
import { unit } from '../../unit';

const ID = 'transformer-theatre';

export const building: Building = {
  id: ID,
  site: ID,
  status: 'open',
  name: L('Transformer Theatre', 'Nhà hát Transformer'),
  summary: L(
    'The transformer itself, opened up: cut text into tokens, follow a sentence through a block, and train a complete small GPT in your browser until it translates phrases it has never read.',
    'Mở hẳn transformer ra xem: cắt văn bản thành token, đi theo một câu qua một block, và huấn luyện một GPT nhỏ nhưng hoàn chỉnh ngay trong trình duyệt cho tới khi nó dịch được những cụm chưa từng đọc.',
  ),
  topics: [
    L('Tokenizers and byte-pair encoding', 'Tokenizer và byte-pair encoding'),
    L('Unicode and token costs', 'Unicode và chi phí token'),
    L('Residual stream', 'Residual stream'),
    L('Causal multi-head attention', 'Multi-head attention có causal mask'),
    L('Positions and RoPE', 'Vị trí và RoPE'),
    L('Norms and MLP', 'Norm và MLP'),
    L('Counting parameters and operations', 'Đếm tham số và phép tính'),
    L('Mixture of experts', 'Mixture of experts'),
    L('Pretraining and scaling', 'Pretraining và scaling'),
    L('Debugging a training run', 'Gỡ lỗi một lần huấn luyện'),
  ],
  load: () => import('./index').then((module) => module.content),
  units: [
    unit(ID, 'tokenizers', 'theory', 16, L('How text becomes tokens', 'Văn bản thành token như thế nào'), L('Byte-pair encoding by hand, bytes and Unicode, why Vietnamese can cost three times as much, special tokens, and the mistakes that begin before the model.', 'Làm byte-pair encoding bằng tay, byte và Unicode, vì sao tiếng Việt có thể tốn gấp ba, token đặc biệt, và những lỗi bắt đầu trước cả mô hình.')),
    unit(ID, 'tokenizer-workshop', 'lab', 18, L('Train a tokenizer', 'Huấn luyện một tokenizer'), L('Real byte-pair encoding on English, Vietnamese and code. One small vocabulary has to serve all three; watch the text melt together merge by merge.', 'Byte-pair encoding thật trên tiếng Anh, tiếng Việt và code. Một bộ từ vựng nhỏ phải phục vụ cả ba; xem văn bản dính dần lại qua từng lần gộp.')),
    unit(ID, 'inside-a-block', 'theory', 18, L('Inside a transformer block', 'Bên trong một transformer block'), L('The residual stream, shapes, masks and heads, rotary positions, norms and MLP, every parameter counted, and what grouped queries, windows and experts cost.', 'Residual stream, các kích thước, mask và head, vị trí xoay, norm và MLP, đếm từng tham số, và cái giá của grouped query, cửa sổ và expert.')),
    unit(ID, 'one-token-through-the-block', 'visualization', 10, L('A sentence through one block', 'Một câu đi qua một block'), L('Small matrices you can read: two heads and five neurons answer who came first. Then the same block without its mask, and without positions.', 'Những ma trận nhỏ đọc được bằng mắt: hai head và năm nơ-ron trả lời con nào đứng trước. Sau đó vẫn block ấy khi thiếu mask, và khi thiếu vị trí.')),
    unit(ID, 'expert-switchboard', 'lab', 18, L('Share the work among experts', 'Chia việc cho các expert'), L('Train a mixture of experts live and watch the router draw its borders. Accuracy, work per input and an even load pull in different directions.', 'Huấn luyện trực tiếp một mixture of experts và xem router tự vạch ranh giới. Độ chính xác, khối lượng tính mỗi đầu vào và tải đều kéo về những hướng khác nhau.')),
    unit(ID, 'how-a-model-is-trained', 'theory', 18, L('How a model is trained', 'Một mô hình được huấn luyện ra sao'), L('Cleaning and deduplicating text, cross-entropy and perplexity, what a run costs, dividing it over machines, checkpoints, and exams that leaked into the textbook.', 'Làm sạch và khử trùng lặp văn bản, cross-entropy và perplexity, chi phí một lần chạy, chia việc cho nhiều máy, checkpoint, và những đề thi lọt vào sách giáo khoa.')),
    unit(ID, 'tiny-gpt', 'lab', 24, L('Train a tiny GPT', 'Huấn luyện một GPT tí hon'), L('A complete transformer learns live on this page. Choose its size, sight and learning rate, watch its writing improve and find the head that does the job.', 'Một transformer hoàn chỉnh học ngay trên trang này. Hãy chọn kích thước, tầm nhìn và learning rate, xem nó viết ngày càng khá hơn và tìm ra head đang làm việc đó.')),
    unit(ID, 'attention-detective', 'challenge', 22, L('Three runs in the night', 'Ba lần chạy trong đêm'), L('A record loss, almost words, and a run that never gets far. Replay each run, examine the model, and repair its training script.', 'Một loss kỷ lục, một mô hình viết gần thành chữ, và một lần chạy mãi không khá lên. Hãy chạy lại từng lần, xem xét mô hình và sửa script huấn luyện.')),
  ],
};
