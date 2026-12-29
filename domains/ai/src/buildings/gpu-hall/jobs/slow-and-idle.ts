import { L } from '@techverse/i18n';
import { programFile, type Command } from '@techverse/practice-room';
import { HelpDesk, NOTEBOOK_GIB, notebookLauncher, Training } from '../engine/colleagues';
import { GIB } from '../engine/hardware';
import { LIBRARY, ollamaOf, type OllamaServer, type Runner } from '../engine/ollama';
import { MORNING, OLLAMA_UNIT, openLab, sit, type GpuLab } from '../lab';
import { num } from '../../../text';
import { diagnosis, GPU_PHASES, hasRead, knows, step, type GpuJob } from '../room/job';

const TAG = 'sampan:8b-instruct-q8_0';
const OVERRIDE = '/etc/systemd/system/ollama.service.d/override.conf';
export const WANTED = { context: 16_384, chats: 2, rate: 30 };

const TICKET = `Since yesterday evening the assistant of the help desk takes a minute for a
short answer. Before that it wrote faster than anyone could read.

A colleague looked at nvidia-smi, found GPU 0 almost idle, and wants to order
a bigger card. Please find out what is going on before we spend money.

What has to hold when you are done:

- model   ${TAG}. The smaller files were tried in autumn and got too many
          part numbers wrong.
- chats   ${WANTED.chats} at the same time, each with a context of ${WANTED.context.toLocaleString('en-US')} tokens or more
- speed   at least ${WANTED.rate} tokens per second in one answer
- the work of nobody else is lost

The service is ollama.service. The cards are shared: /srv/team/GPU-RULES.md
`;
const RULES = `Who may use the two cards

GPU 0   services of the company first, notebooks when there is room
GPU 1   training runs, booked in the calendar

- Never end the training run of somebody else. It loses everything since the
  last checkpoint.
- A notebook kernel that has done nothing for 24 hours may be ended by whoever
  is on duty. The notebook is a file and stays, only its variables are gone.
  journalctl -u jupyter shows when it was used last.
`;
const JUPYTER_UNIT = `[Unit]
Description=JupyterLab of the data team

[Service]
User=minh
ExecStart=/srv/notebooks/venv/bin/jupyter-lab --ip 127.0.0.1 --port 8888 --no-browser
Restart=on-failure

[Install]
WantedBy=multi-user.target
`;
const SETTINGS = `[Service]
Environment="OLLAMA_CONTEXT_LENGTH=65536"
Environment="OLLAMA_NUM_PARALLEL=2"
Environment="OLLAMA_KEEP_ALIVE=30m"
`;
const FRIDAY = MORNING - 3 * 86_400_000 - 16.8 * 3_600_000;

const wanted = (lab: GpuLab): { server: OllamaServer; runner: Runner } | null => {
  const server = ollamaOf(lab.machine);
  const runner = server?.runners.get(TAG);
  return server && runner ? { server, runner } : null;
};

const notebookOn = (lab: GpuLab): number => [...lab.machine.processes.values()].filter((entry) => entry.user === 'minh').reduce((sum, entry) => sum + (entry.vram.get(0) ?? 0), 0);
const training = (lab: GpuLab): boolean => [...lab.machine.daemons].some((daemon) => daemon instanceof Training && daemon.process !== null);

const causes: Command = diagnosis([
  { id: 'driver', text: L('The driver is broken, and Ollama computes everything on the CPU', 'Driver bị hỏng, và Ollama tính mọi thứ trên CPU'), because: L('nvidia-smi answers, the log of Ollama lists both cards, and a part of the model does run on GPU 0. Without a driver `ollama ps` would say 100% CPU.', 'nvidia-smi vẫn trả lời, log của Ollama liệt kê cả hai card, và một phần mô hình đúng là đang chạy trên GPU 0. Nếu không có driver, `ollama ps` sẽ ghi 100% CPU.') },
  { id: 'training-load', text: L('The training run takes the computing time away from the assistant', 'Lần huấn luyện chiếm mất thời gian tính toán của trợ lý'), because: L('It keeps GPU 1 busy. The assistant computes on GPU 0, which has nearly nothing to do, and cards do not share their computing time.', 'Nó làm GPU 1 bận. Trợ lý tính trên GPU 0, card gần như không có việc gì, và các card không dùng chung thời gian tính toán.') },
  { id: 'split', right: true, text: L('The model did not fit into the free memory of a card, so the CPU computes a part of its layers', 'Mô hình không vừa phần bộ nhớ còn trống của card, nên CPU phải tính một phần số lớp'), because: L(`\`ollama ps\` shows the split. A token has to pass through every layer, and the layers in main memory take most of the time, so the GPU waits. Two things use up GPU 0: a kernel that has held ${NOTEBOOK_GIB} GiB since Friday, and settings that reserve a cache of 2 × 65,536 tokens.`, `\`ollama ps\` cho thấy việc chia đôi. Mỗi token phải đi qua mọi lớp, và những lớp nằm trong bộ nhớ chính tốn phần lớn thời gian, nên GPU phải ngồi chờ. Có hai thứ chiếm hết GPU 0: một kernel giữ ${num(NOTEBOOK_GIB, 1).vi} GiB từ thứ Sáu, và cấu hình đặt trước một cache 2 × 65.536 token.`) },
  { id: 'queue', text: L('Too many people ask at once, and the requests wait in a queue', 'Quá nhiều người hỏi cùng lúc, và các yêu cầu phải xếp hàng'), because: L('A queue delays the first word. Here each word comes slowly after the first one: the eval rate of a single answer is far too low.', 'Hàng đợi làm chậm từ đầu tiên. Ở đây các từ sau từ đầu tiên cũng ra rất chậm: eval rate của một câu trả lời riêng lẻ đã quá thấp.') },
  { id: 'small', text: L('The card is too small for this model, and only a bigger one helps', 'Card quá nhỏ cho mô hình này, và chỉ có card lớn hơn mới giúp được'), because: L('The file has 8 GiB and the card 22 GiB. What it is asked to hold besides the file is the problem.', 'Tệp mô hình là 8 GiB còn card có 22 GiB. Vấn đề nằm ở những thứ khác mà card bị bắt phải giữ cùng với tệp đó.') },
]);

export const slowAndIdle: GpuJob = {
  id: 'slow-and-idle',
  scored: true,
  phases: GPU_PHASES,
  brief: L(
    'The assistant of the help desk needs a minute for a short answer, and the GPU beside it is almost idle. Somebody wants to buy a bigger card. Find out who is waiting for whom, and bring the speed back on the hardware that is there. You are not the only one who uses it.',
    'Trợ lý của bộ phận hỗ trợ cần cả phút cho một câu trả lời ngắn, trong khi GPU gần như ngồi không. Có người muốn mua card lớn hơn. Hãy tìm xem ai đang chờ ai, và lấy lại tốc độ ngay trên phần cứng đang có. Bạn không phải người duy nhất dùng máy này.',
  ),
  handover: L('You know why the GPU waits. Now give the model room, without taking anything from people who still need it.', 'Bạn đã biết vì sao GPU phải chờ. Giờ hãy tạo chỗ cho mô hình, mà không lấy đi thứ gì của người vẫn đang cần.'),
  debrief: L(
    'Nothing was broken, and nothing complained: a server of this kind puts on the CPU what does not fit, and goes on. A low GPU utilisation together with a slow answer means that the GPU waits for something. Look at where the layers are first. The split is made when the model is loaded, so freeing memory helps only after the next load.',
    'Không có gì hỏng, và cũng không có gì báo lỗi: loại server này đẩy sang CPU những gì không vừa, rồi cứ thế chạy tiếp. GPU ít việc đi cùng với câu trả lời chậm nghĩa là GPU đang chờ thứ gì đó. Trước hết hãy xem các lớp nằm ở đâu. Việc chia lớp được quyết định khi nạp mô hình, nên giải phóng bộ nhớ chỉ có tác dụng sau lần nạp tiếp theo.',
  ),
  start: () =>
    sit(
      openLab({
        cards: 2,
        tags: LIBRARY.filter((tag) => tag.name === TAG),
        accounts: [
          { name: 'minh', uid: 1001 },
          { name: 'lan', uid: 1002 },
        ],
        launchers: { 'jupyter-lab': notebookLauncher(FRIDAY) },
        files: {
          '/home/ops/TICKET.md': { owner: 'ops', content: TICKET },
          '/srv/team/GPU-RULES.md': RULES,
          '/usr/lib/systemd/system/ollama.service': OLLAMA_UNIT,
          [OVERRIDE]: SETTINGS,
          '/etc/systemd/system/jupyter.service': JUPYTER_UNIT,
          '/srv/notebooks/venv/bin/jupyter-lab': { content: programFile('jupyter-lab'), mode: 0o755 },
          '/home/lan/train.py': { owner: 'lan', content: '# Trains an adapter on corrected part numbers. A checkpoint every hour.\n' },
        },
        prepare: ({ machine, session, units, world }) => {
          world.now = FRIDAY;
          machine.skip(FRIDAY);
          units.enable('jupyter');
          units.start('jupyter');
          world.now = MORNING - 5.6 * 3_600_000;
          machine.skip(world.now);
          new Training(machine);
          units.enable('ollama');
          units.start('ollama');
          world.now = MORNING - 90_000;
          machine.skip(world.now);
          new HelpDesk(machine, TAG);
          session.advance(90_000);
        },
        extra: (): Record<string, Command> => ({ diagnose: causes }),
      }),
    ),
  objectives: [
    step(
      'find',
      'ticket',
      L('Read the ticket and the rules for the two cards', 'Đọc phiếu yêu cầu và quy định dùng hai card'),
      L('`cat TICKET.md`, then the file that its last line names.', '`cat TICKET.md`, rồi tới tệp mà dòng cuối của phiếu nhắc tới.'),
      ['cat TICKET.md', 'cat /srv/team/GPU-RULES.md'],
      (lab) => hasRead(lab, /Since yesterday evening/) && hasRead(lab, /Who may use the two cards/),
    ),
    step(
      'find',
      'where',
      L('Find out where the model runs, and who else is on the cards', 'Tìm xem mô hình đang chạy ở đâu, và còn ai dùng các card'),
      L('`ollama ps` shows how a loaded model is divided. `nvidia-smi` lists the processes on both cards, and `ps -o pid,user,etime,time,args -p PID` tells whose they are and how much they have computed.', '`ollama ps` cho biết mô hình đã nạp được chia thế nào. `nvidia-smi` liệt kê tiến trình trên cả hai card, còn `ps -o pid,user,etime,time,args -p PID` cho biết của ai và đã tính toán bao nhiêu.'),
      ['ollama ps', 'nvidia-smi', 'ps aux --sort=-%cpu | head -6'],
      (lab) => knows(lab, 'saw:ollama-ps', 'saw:gpu-user'),
    ),
    step(
      'find',
      'cause',
      L('Say why the GPU waits: `diagnose` lists the choices', 'Nêu lý do GPU phải chờ: `diagnose` liệt kê các lựa chọn'),
      L('`ollama run MODEL --verbose "a question"` prints the eval rate. Compare the size in `ollama ps` with the memory that was free on GPU 0, then look into `systemctl cat ollama` for what makes it so big.', '`ollama run MODEL --verbose "một câu hỏi"` in ra eval rate. Hãy so kích thước trong `ollama ps` với phần bộ nhớ còn trống trên GPU 0, rồi xem `systemctl cat ollama` để biết vì sao nó lớn đến thế.'),
      ['systemctl cat ollama', 'journalctl -u ollama -n 5', 'journalctl -u jupyter', 'diagnose 3'],
      (lab) => knows(lab, 'diagnosed'),
    ),
    step(
      'repair',
      'room',
      L('Free the memory on GPU 0 that nobody uses, and leave the running work alone', 'Giải phóng phần bộ nhớ trên GPU 0 mà không ai dùng, và đừng đụng vào việc đang chạy'),
      L('The rules say whose process may be ended, and what proves that it is idle. Another account owns it, so the signal needs `sudo`.', 'Quy định nói rõ được phép kết thúc tiến trình nào, và điều gì chứng minh nó đang không làm gì. Nó thuộc tài khoản khác, nên gửi tín hiệu cần `sudo`.'),
      ['sudo pkill -f ipykernel_launcher'],
      (lab) => notebookOn(lab) < GIB && training(lab),
    ),
    step(
      'repair',
      'fits',
      L(`Bring every layer of ${TAG} onto a GPU, for 2 chats with 16,384 tokens or more each`, `Đưa mọi lớp của ${TAG} lên GPU, cho 2 cuộc chat, mỗi cuộc từ 16.384 token trở lên`),
      L(
        'The cache is reserved for context × parallel chats, at 144 KiB per token: 131,072 tokens are 18 GiB, on top of 8 GiB of weights. Change the settings with `sudo systemctl edit ollama` or in the override file, then `daemon-reload` and `restart`. The change has to be in the file, so that it survives the next start.',
        'Cache được đặt trước cho context × số cuộc chat song song, mỗi token 144 KiB: 131.072 token là 18 GiB, cộng với 8 GiB trọng số. Hãy đổi cấu hình bằng `sudo systemctl edit ollama` hoặc sửa tệp override, rồi `daemon-reload` và `restart`. Thay đổi phải nằm trong tệp để còn hiệu lực ở lần khởi động sau.',
      ),
      [`sudo sed -i 's/CONTEXT_LENGTH=65536/CONTEXT_LENGTH=16384/' ${OVERRIDE}`, 'sudo systemctl daemon-reload', 'sudo systemctl restart ollama', 'sleep 10', 'ollama ps'],
      (lab) => {
        const found = wanted(lab);
        if (!found) return false;
        const { server, runner } = found;
        const { settings } = server;
        return runner.split.onHost === 0 && settings.context >= WANTED.context && settings.parallel >= WANTED.chats && lab.units.state('ollama').pid === server.process.pid && !lab.units.isStale('ollama');
      },
    ),
    step(
      'repair',
      'speed',
      L('Show that one answer comes with 30 tokens per second or more', 'Cho thấy một câu trả lời đạt từ 30 token mỗi giây trở lên'),
      L('`ollama run MODEL --verbose "a question"` prints the numbers after the answer. The eval rate is the one that counts here.', '`ollama run MODEL --verbose "một câu hỏi"` in các con số sau câu trả lời. Ở đây con số cần xem là eval rate.'),
      [`ollama run ${TAG} --verbose "What does a KV cache hold?"`],
      (lab, since) => ollamaOf(lab.machine)?.answered.some((entry) => entry.at >= since && entry.tag === TAG && entry.onHost === 0 && entry.rate >= WANTED.rate) ?? false,
      { final: true },
    ),
  ],
};
