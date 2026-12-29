import type { Building } from '@techverse/domain-contracts';
import { L } from '@techverse/i18n';
import { unit } from '../../unit';

const ID = 'gpu-hall';

export const building: Building = {
  id: ID,
  site: ID,
  status: 'open',
  name: L('GPU Hall', 'Sảnh GPU'),
  summary: L('Sit down at a machine with real limits and serve models on it: fit them into the memory, put them into production, and repair them when they fail.', 'Ngồi trước một cỗ máy có giới hạn thật và phục vụ mô hình trên đó: xếp cho vừa bộ nhớ, đưa vào vận hành, và sửa khi chúng hỏng.'),
  topics: [
    L('GPU memory: weights, KV cache and runtime', 'Bộ nhớ GPU: trọng số, KV cache và runtime'),
    L('Number formats: BF16, FP8, 4-bit and GGUF', 'Định dạng số: BF16, FP8, 4 bit và GGUF'),
    L('Reading nvidia-smi, logs and metrics', 'Đọc nvidia-smi, log và metrics'),
    L('vLLM, llama.cpp and Ollama', 'vLLM, llama.cpp và Ollama'),
    L('Services with systemd and Docker, API keys, firewall', 'Dịch vụ với systemd và Docker, API key, tường lửa'),
    L('LoRA adapters beside a base model', 'LoRA adapter bên cạnh mô hình gốc'),
    L('Load tests, preemption and out-of-memory errors', 'Thử tải, preemption và lỗi hết bộ nhớ'),
    L('Chat templates, tokenizers and sampling defaults', 'Chat template, tokenizer và thiết lập lấy mẫu mặc định'),
    L('Several GPUs, Kubernetes, rent or buy', 'Nhiều GPU, Kubernetes, thuê hay mua'),
  ],
  load: () => import('./index').then((m) => m.content),
  units: [
    unit(ID, 'anatomy-of-a-gpu-server', 'theory', 16, L('Anatomy of a GPU server', 'Giải phẫu một GPU server'), L('Memory, bandwidth and compute of a card, what has to fit into it, number formats, drivers and containers, and what nvidia-smi leaves out.', 'Bộ nhớ, băng thông và sức tính của một card, những gì phải vừa trong đó, định dạng số, driver và container, và điều nvidia-smi không nói.')),
    unit(ID, 'first-model', 'lab', 25, L('Your first model server', 'Server mô hình đầu tiên của bạn'), L('Look at the machine, download a model, serve it, read a streamed answer with curl, and give the memory back.', 'Xem cỗ máy, tải một mô hình, phục vụ nó, đọc câu trả lời theo luồng bằng curl, rồi trả lại bộ nhớ.')),
    unit(ID, 'serving-engines', 'theory', 16, L('Serving engines', 'Các engine phục vụ mô hình'), L('The files of a model, three kinds of server, one API for all, the settings that matter, adapters, health, metrics and an open port.', 'Các tệp của một mô hình, ba loại server, một API cho tất cả, những thiết lập đáng kể, adapter, sức khoẻ, metrics và một cổng để mở.')),
    unit(ID, 'request-through-the-server', 'visualization', 10, L('A request through the server', 'Một yêu cầu đi qua server'), L('Follow a streaming chat from the gateway to the GPU and back, a model from the disk into the VRAM, and one step that two cards share.', 'Theo một cuộc chat từ gateway tới GPU rồi quay lại, một mô hình từ ổ đĩa vào VRAM, và một bước mà hai card chia nhau.')),
    unit(ID, 'fit-the-model', 'lab', 35, L('Make it fit', 'Xếp cho vừa'), L('Two teams, two cards, and models that do not fit. Work out the memory, choose format and settings, and prove it with a load test.', 'Hai nhóm, hai card, và những mô hình không vừa. Tính bộ nhớ, chọn định dạng và thiết lập, rồi chứng minh bằng một bài thử tải.')),
    unit(ID, 'production-server', 'lab', 40, L('A server others depend on', 'Server mà người khác phụ thuộc vào'), L('A service that starts by itself, keeps its key secret, lets in two machines only, serves an adapter and survives a crash.', 'Một dịch vụ tự khởi động, giữ kín khoá, chỉ cho hai máy vào, phục vụ một adapter và sống sót qua sự cố.')),
    unit(ID, 'many-gpus', 'theory', 16, L('Many GPUs', 'Nhiều GPU'), L('Copies, split matrices and split layers, why the link between cards matters, GPUs in Kubernetes, and renting against buying.', 'Bản sao, chia ma trận và chia lớp, vì sao đường nối giữa các card lại quan trọng, GPU trong Kubernetes, và thuê so với mua.')),
    unit(ID, 'out-of-memory-at-noon', 'challenge', 35, L('Out of memory at noon', 'Hết bộ nhớ lúc giữa trưa'), L('The chat dies every day at twelve and comes back by itself. Two services share the card, and both have a promise to keep.', 'Ngày nào chat cũng chết lúc mười hai giờ rồi tự sống lại. Hai dịch vụ dùng chung card, và cả hai đều có lời hứa phải giữ.')),
    unit(ID, 'slow-and-idle', 'challenge', 30, L('Slow, with an idle GPU', 'Chậm, mà GPU ngồi không'), L('An answer takes a minute while the card does nearly nothing. Find out who waits for whom before somebody buys new hardware.', 'Một câu trả lời mất cả phút trong khi card gần như không làm gì. Hãy tìm xem ai chờ ai trước khi có người mua phần cứng mới.')),
    unit(ID, 'fast-but-wrong', 'challenge', 35, L('Fast, but wrong', 'Nhanh, nhưng sai'), L('A new model, green dashboards, and nonsense in every answer. Forty questions with known answers are your instrument.', 'Một mô hình mới, bảng theo dõi xanh rì, và câu trả lời nào cũng vô nghĩa. Bốn mươi câu hỏi đã biết đáp án là dụng cụ của bạn.')),
  ],
};
