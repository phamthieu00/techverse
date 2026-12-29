import { L } from '@techverse/i18n';
import { cached } from '../engine/hub';
import { readyServers } from '../engine/programs';
import { totalBytes } from '../engine/hardware';
import { openLab, sit, type GpuLab } from '../lab';
import { GPU_PHASES, hasRead, knows, step, type GpuJob } from '../room/job';

const REPO = 'sampan/Sampan-1.7B-Instruct';
const HUB = '/home/ops/.cache/huggingface/hub';
const URL = 'http://localhost:8000';
const chat = (question: string, more = ''): string => `'{"model": "${REPO}", ${more}"messages": [{"role": "user", "content": "${question}"}]}'`;

const servers = (lab: GpuLab) => readyServers(lab.machine).filter((server) => server.model?.name === REPO);
/** A chat that was answered, by a server that still runs or by one that is gone. */
const talked = (lab: GpuLab, stream: boolean): boolean => servers(lab).some((server) => server.served.some((entry) => entry.status === 200 && entry.stream === stream && entry.path === '/v1/chat/completions'));

export const firstModel: GpuJob = {
  id: 'first-model',
  scored: false,
  phases: GPU_PHASES,
  brief: L(
    'You have a machine with one GPU and nothing on it. Look at the hardware, fetch a small model, start a server for it, talk to it, and shut it down so that the memory is free again.',
    'Bạn có một máy với một GPU và chưa chạy gì cả. Hãy xem phần cứng, tải một mô hình nhỏ, chạy server cho nó, trò chuyện với nó, rồi tắt nó sao cho bộ nhớ được trả lại.',
  ),
  handover: L('The machine is ready and the model is on the disk. Now make a server out of it.', 'Máy đã sẵn sàng và mô hình đã nằm trên ổ đĩa. Giờ hãy biến nó thành một server.'),
  debrief: L(
    'You have gone the whole way once: card, disk, weights, server, request, stop. The model takes 3.1 GiB, and the server took almost the whole card all the same, because the rest became KV cache. That is normal, and it is why memory in use says little about how busy a card is.',
    'Bạn đã đi trọn một vòng: card, ổ đĩa, trọng số, server, request, dừng. Mô hình chỉ chiếm 3,1 GiB, vậy mà server lấy gần hết card, vì phần còn lại thành KV cache. Điều đó là bình thường, và cũng là lý do bộ nhớ đang dùng nói rất ít về việc card bận hay rảnh.',
  ),
  start: () => sit(openLab({ files: { '/home/ops/README.md': { owner: 'ops', content: `This machine is yours for the morning.\n\nGoal: serve ${REPO} on port 8000, talk to it, stop it cleanly.\nType help for the commands, hf for the list of models.\n` } } })),
  objectives: [
    step(
      'look',
      'card',
      L('Which GPU is in this machine, how much memory does it have, and is anybody using it?', 'Máy này có GPU nào, bộ nhớ bao nhiêu, và có ai đang dùng nó không?'),
      L('`nvidia-smi` shows all three. The column `Memory-Usage` holds used MiB / total MiB, and the table at the bottom lists the processes.', '`nvidia-smi` cho biết cả ba. Cột `Memory-Usage` ghi số MiB đang dùng / tổng số MiB, còn bảng ở dưới cùng liệt kê các tiến trình.'),
      ['nvidia-smi'],
      (lab) => knows(lab, 'saw:gpu'),
    ),
    step(
      'look',
      'machine',
      L('How much memory and disk does the machine itself have?', 'Bản thân máy có bao nhiêu RAM và ổ đĩa?'),
      L('Weights go from the network to the disk, from the disk through the memory of the machine, and from there to the card. `free -h` shows the memory, `df -h` the disk.', 'Trọng số đi từ mạng xuống ổ đĩa, từ ổ đĩa qua RAM của máy, rồi mới tới card. `free -h` cho xem RAM, `df -h` cho xem ổ đĩa.'),
      ['free -h', 'df -h'],
      (lab) => knows(lab, 'saw:ram', 'saw:disk'),
    ),
    step(
      'look',
      'download',
      L(`Download ${REPO} from the hub`, `Tải ${REPO} từ hub`),
      L('`hf download ORG/NAME` fetches all files of a repository into a cache in your home directory. `--dry-run` tells the size first. It prints the directory when it is done.', '`hf download ORG/TÊN` tải mọi tệp của một repository vào thư mục cache trong home của bạn. `--dry-run` cho biết dung lượng trước. Khi xong, nó in ra đường dẫn thư mục.'),
      [`hf download ${REPO} --dry-run`, `hf download ${REPO}`],
      (lab) => cached(lab.host.fs, HUB, REPO) !== null,
    ),
    step(
      'look',
      'card-of-the-model',
      L('Read what the model says about itself: its README or its config.json', 'Đọc xem mô hình tự giới thiệu gì: README hoặc config.json của nó'),
      L('The last line of `hf download` is the directory. `$(hf download … --quiet)` puts it into another command. In config.json, layers, key/value heads and head size decide how big the KV cache gets.', 'Dòng cuối của `hf download` là đường dẫn thư mục. `$(hf download … --quiet)` đưa nó vào một lệnh khác. Trong config.json, số layer, số head key/value và kích thước head quyết định KV cache lớn tới đâu.'),
      [`cat $(hf download ${REPO} --quiet)/README.md`, `cat $(hf download ${REPO} --quiet)/config.json`],
      (lab) => hasRead(lab, /An invented model|"num_hidden_layers"/),
    ),
    step(
      'serve',
      'start',
      L('Serve the model on port 8000 and wait until it is ready', 'Phục vụ mô hình trên cổng 8000 và chờ tới khi sẵn sàng'),
      L('`vllm serve MODEL` stays in front and fills the terminal with its log. `> serve.log 2>&1 &` sends the log to a file and gives you the prompt back. It needs about 20 seconds: `sleep 25`, then look at the end of the log.', '`vllm serve MODEL` chạy ở phía trước và đổ log ra terminal. `> serve.log 2>&1 &` ghi log vào tệp và trả lại dấu nhắc lệnh cho bạn. Nó cần khoảng 20 giây: `sleep 25`, rồi xem cuối log.'),
      [`vllm serve ${REPO} > serve.log 2>&1 &`, 'sleep 25', 'tail -4 serve.log'],
      (lab) => servers(lab).length > 0,
    ),
    step(
      'serve',
      'log',
      L('Find in its log how many tokens the KV cache holds', 'Tìm trong log xem KV cache chứa được bao nhiêu token'),
      L('The line starts with `GPU KV cache size`. The second number in it divides the cache by the longest request that is allowed: so many requests of full length fit at once.', 'Dòng đó bắt đầu bằng `GPU KV cache size`. Con số thứ hai là kích thước cache chia cho độ dài tối đa được phép của một yêu cầu: chừng đó yêu cầu dài hết cỡ sẽ vừa cùng lúc.'),
      ["grep 'KV cache' serve.log"],
      (lab) => knows(lab, 'saw:start-log') || hasRead(lab, /GPU KV cache size/),
    ),
    step(
      'serve',
      'health',
      L('Ask the server whether it is healthy, and under which name it offers the model', 'Hỏi server xem nó có khoẻ không, và nó cung cấp mô hình dưới tên nào'),
      L('`/health` answers with status 200 and an empty body, so let `curl` print the status: `-w "%{http_code}\\n"`. `/v1/models` lists the names. A client has to use exactly such a name.', '`/health` trả về mã 200 và nội dung rỗng, nên hãy để `curl` in mã đó ra: `-w "%{http_code}\\n"`. `/v1/models` liệt kê các tên. Client phải dùng đúng một trong các tên đó.'),
      [`curl -s -w '%{http_code}\\n' ${URL}/health`, `curl -s ${URL}/v1/models | jq`],
      (lab) => [...lab.world.facts].some((fact) => /^got:gpu-1:\d+\/health:200$/.test(fact)) && [...lab.world.facts].some((fact) => /^got:gpu-1:\d+\/v1\/models:200$/.test(fact)),
    ),
    step(
      'serve',
      'chat',
      L('Send a chat request and read the answer and the token counts', 'Gửi một yêu cầu chat, đọc câu trả lời và số token'),
      L('POST to `/v1/chat/completions` with a model name and a list of messages. `--json` sets the method and the content type for you. With a plain `-d` the server answers 415, because curl then calls the body a web form.', 'POST tới `/v1/chat/completions` với tên mô hình và danh sách message. `--json` đặt sẵn phương thức và content type cho bạn. Nếu chỉ dùng `-d`, server trả về 415, vì khi đó curl khai báo nội dung là một form web.'),
      [`curl -s ${URL}/v1/chat/completions --json ${chat('What is a KV cache?')} | jq`],
      (lab) => talked(lab, false),
    ),
    step(
      'serve',
      'stream',
      L('Ask again, and let the answer stream', 'Hỏi lại, lần này nhận câu trả lời theo kiểu streaming'),
      L('Add `"stream": true` to the JSON and `-N` to curl, which stops curl from holding lines back. Each `data:` line carries the next piece, and `data: [DONE]` ends the stream.', 'Thêm `"stream": true` vào JSON và `-N` cho curl để curl không giữ dòng lại. Mỗi dòng `data:` mang mẩu tiếp theo, và `data: [DONE]` kết thúc luồng.'),
      [`curl -sN ${URL}/v1/chat/completions --json ${chat('Hello', '"stream": true, ')}`],
      (lab) => talked(lab, true),
    ),
    step(
      'serve',
      'memory',
      L('Look at the card again. How much memory does this small model hold now?', 'Xem lại card. Mô hình nhỏ này đang giữ bao nhiêu bộ nhớ?'),
      L('The server takes what is free and makes KV cache out of it, because every token in the cache is room for one more conversation. The weights are only a small part.', 'Server lấy hết phần còn trống để làm KV cache, vì mỗi token trong cache là chỗ cho thêm hội thoại. Trọng số chỉ là một phần nhỏ.'),
      ['nvidia-smi'],
      (lab) => knows(lab, 'saw:gpu-user'),
    ),
    step(
      'stop',
      'clean-stop',
      L('Stop the server cleanly, so that it leaves with exit code 0 and the memory of the card is free', 'Dừng server một cách sạch sẽ, để nó thoát với mã 0 và bộ nhớ của card được trả lại'),
      L('`kill PID` sends SIGTERM: the server finishes its work and leaves. `kill -9` gives it no chance to do so. `jobs` and `pgrep -a vllm` show the PID, and `kill %1` means the first job.', '`kill PID` gửi SIGTERM: server làm nốt việc rồi thoát. `kill -9` không cho nó cơ hội đó. `jobs` và `pgrep -a vllm` cho biết PID, còn `kill %1` nghĩa là job thứ nhất.'),
      ['kill %1', 'sleep 3', 'tail -3 serve.log', 'nvidia-smi --query-gpu=memory.used --format=csv'],
      (lab) => lab.jobs.some((job) => job.ended === 0) && lab.machine.used(0) === 0,
    ),
    step(
      'stop',
      'smaller',
      L('Start it again so that only programs on this machine can reach it, and so that at least half of the card stays free', 'Chạy lại sao cho chỉ chương trình trên chính máy này truy cập được, và ít nhất một nửa card còn trống'),
      L('Without `--host` the server listens on every address. `--host 127.0.0.1` keeps it to the machine. `--gpu-memory-utilization` is the share of the whole card that this server may take, weights included.', 'Không có `--host`, server nghe trên mọi địa chỉ. `--host 127.0.0.1` giữ nó trong nội bộ máy. `--gpu-memory-utilization` là phần của cả card mà server này được lấy, tính cả trọng số.'),
      [`vllm serve ${REPO} --host 127.0.0.1 --gpu-memory-utilization 0.45 > serve.log 2>&1 &`, 'sleep 25', "grep 'KV cache size' serve.log", 'nvidia-smi --query-gpu=memory.used,memory.free --format=csv'],
      (lab) => servers(lab).some((server) => server.config.host === '127.0.0.1' || server.config.host === 'localhost') && lab.machine.used(0) <= totalBytes(lab.machine.cards[0]) / 2,
    ),
  ],
};
