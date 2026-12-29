import { L } from '@techverse/i18n';
import { failure, joined, programFile, type Command } from '@techverse/practice-room';
import { GIB, totalBytes } from '../engine/hardware';
import { planMemory, TRANSIENT, usedBytes } from '../engine/memory';
import { readyServers } from '../engine/programs';
import { BYTES_PER_DOCUMENT, rerankMs, RERANKER_BASE, RERANKER_CONFIG, rerankerOf } from '../engine/reranker';
import { percentile } from '../engine/scheduler';
import { Traffic, type Pace } from '../engine/traffic';
import type { VllmServer } from '../engine/vllm';
import { MORNING, openLab, sit, type GpuLab } from '../lab';
import { diagnosis, GPU_PHASES, hasRead, knows, step, type GpuJob } from '../room/job';

export const NOON: Pace = { chats: 24, prompt: 1600, answer: 400, searchEvery: 1000, documents: 64 };
const QUIET: Pace = { chats: 3, prompt: 700, answer: 200, searchEvery: 4000, documents: 10 };
export const NEEDED = { tokens: NOON.chats * (NOON.prompt + NOON.answer), score: 90, searchMs: 450 };

const MODEL = '/srv/models/Sampan-8B-Instruct-FP8';
const CHAT_UNIT = `[Unit]
Description=Chat model of Paperboat
After=network-online.target

[Service]
User=vllm
ExecStart=/usr/bin/vllm serve ${MODEL} --served-model-name paperboat-chat --max-model-len 8192 --gpu-memory-utilization 0.86
Restart=always
RestartSec=5

[Install]
WantedBy=multi-user.target
`;
const RERANKER_UNIT = `[Unit]
Description=Reranker of the search

[Service]
User=vllm
ExecStart=/opt/reranker/bin/reranker --config ${RERANKER_CONFIG}
Restart=always
RestartSec=2

[Install]
WantedBy=multi-user.target
`;
const RERANKER_README = `Reranker: sorts the hits of the search by how well they fit the question.

It cuts a request into batches of at most MAX_BATCH documents (${RERANKER_CONFIG}).

memory   ${(RERANKER_BASE / GIB).toFixed(1)} GiB for the model, plus about ${BYTES_PER_DOCUMENT / 1024 ** 2} MiB for each document of the largest batch so far.
         The memory pool gives nothing back until the service is restarted.
time     about 25 ms for each batch, plus 6 ms for each document in it.
metrics  http://localhost:8010/metrics
`;
const TICKET = `Third day in a row: at noon the chat answers with errors for about half a
minute, and then it works again. In the morning everything is fine. Nobody
has touched the chat service.

What has to hold at noon, with both services on this one card:

- chat    ${NOON.chats} conversations at once, ${NOON.prompt} tokens in and ${NOON.answer} out, all of them in
          the KV cache (${NEEDED.tokens.toLocaleString('en-US')} tokens), and a model with a score of ${NEEDED.score} or more
- search  requests of ${NOON.documents} documents, 95% of them answered within ${NEEDED.searchMs} ms
- no crash, no failed request, no preemption

The chat service is chat.service, the search is reranker.service.

  diagnose       lists what might be behind it, diagnose N answers
  replay-noon    restarts both services as the job at 3 a.m. does, and plays
                 two minutes of recorded noon traffic
`;

/** What the chat server takes when it starts beside a fresh reranker, whatever the card looks like right now. */
function claim(server: VllmServer) {
  const { config, model, machine } = server;
  if (!model) return null;
  const total = totalBytes(machine.cards[0]);
  return planMemory(model.shape, model.bytes, total, total - RERANKER_BASE, {
    ...(config.share !== undefined ? { share: config.share } : {}),
    ...(config.kvBytes !== undefined ? { kvBytes: config.kvBytes } : {}),
    maxSeqs: config.maxSeqs,
    batchedTokens: config.batchedTokens,
    eager: config.eager,
    cards: config.cards,
    offload: config.offloadGiB * GIB,
    lora: null,
  });
}

/** The chat server that systemd runs, not one from a shell. */
const chatOf = (lab: GpuLab): VllmServer | undefined => readyServers(lab.machine).find((server) => server.api.pid === lab.units.state('chat').pid);

export function bothFit(lab: GpuLab): boolean {
  const [server, reranker] = [chatOf(lab), rerankerOf(lab.machine)];
  const plan = server && claim(server);
  if (!plan || !reranker) return false;
  return usedBytes(plan) + RERANKER_BASE + Math.min(reranker.maxBatch, NOON.documents) * BYTES_PER_DOCUMENT + TRANSIENT <= totalBytes(lab.machine.cards[0]);
}

const replay =
  (lab: GpuLab, traffic: Traffic): Command =>
  (ctx) => {
    const { machine, units } = lab;
    if (ctx.host !== lab.host) return failure('replay-noon: run it on gpu-1');
    for (const name of ['reranker', 'chat']) units.restart(name);
    const begin = machine.now;
    while (!chatOf(lab) && machine.now < begin + 90_000) ctx.session.advance(500);
    if (!chatOf(lab)) return failure('replay-noon: chat.service was not ready after 90 seconds. Look at journalctl -u chat -n 30');
    traffic.reset();
    traffic.recording = NOON;
    const server = chatOf(lab);
    const before = { restarts: units.state('chat').restarts, preemptions: server?.engine?.totals.preemptions ?? 0 };
    let preemptions = 0;
    for (let second = 0; second < 120; second++) {
      ctx.session.advance(1000);
      if (server?.engine) preemptions = server.engine.totals.preemptions - before.preemptions;
    }
    traffic.recording = null;
    const { chats, searches } = traffic.tally;
    const crashes = units.state('chat').restarts - before.restarts;
    const slow = percentile(searches.ms, 95);
    const rows: [boolean, string, string][] = [
      [crashes === 0 && chatOf(lab) !== undefined, 'chat crashes', String(crashes)],
      [chats.lost === 0, 'chat requests lost', `${chats.lost} of ${chats.done + chats.lost}`],
      [chats.peak >= NOON.chats, 'chats running at once', `${chats.peak}, wanted ${NOON.chats}`],
      [preemptions === 0, 'preemptions', String(preemptions)],
      [searches.failed === 0 && searches.retries === 0, 'search batches out of memory', String(searches.failed + searches.retries)],
      [slow <= NEEDED.searchMs, 'search, 95th percentile', `${slow.toFixed(0)} ms, allowed ${NEEDED.searchMs} ms`],
    ];
    const passed = rows.every(([good]) => good);
    if (passed) lab.world.facts.add('replay:pass');
    return { out: joined(['Restarted reranker and chat, then played two minutes of noon traffic.', '', ...rows.map(([good, name, value]) => `  ${good ? 'ok    ' : 'FAILED'}  ${name.padEnd(30)} ${value}`), '', passed ? 'Noon can come.' : 'Noon would break again.']), code: passed ? 0 : 1 };
  };

export const outOfMemory: GpuJob = {
  id: 'out-of-memory-at-noon',
  scored: true,
  phases: GPU_PHASES,
  brief: L(
    'Every day at noon the chat dies for half a minute and comes back by itself. In the morning nothing is wrong. Two services share the card, and both have to keep their promise. Find out what happens at noon, and change it for good.',
    'Ngày nào cũng vậy, đúng trưa là chat chết nửa phút rồi tự sống lại. Buổi sáng không có gì sai. Hai dịch vụ dùng chung một card, và cả hai đều phải giữ lời hứa của mình. Hãy tìm hiểu điều gì xảy ra lúc trưa, và sửa cho dứt điểm.',
  ),
  handover: L('You know the cause. Repair it without breaking either promise, and make it last: the job at 3 a.m. starts both services again from their files.', 'Bạn đã biết nguyên nhân. Hãy sửa mà không phá vỡ lời hứa nào, và sửa cho bền: tác vụ lúc 3 giờ sáng khởi động lại cả hai dịch vụ từ các tệp cấu hình.'),
  debrief: L(
    'A server that calculates its memory once at the start cannot react when a neighbour grows later. The victim wrote the error, while the cause sat in another process. Two limits cured it: a batch size that bounds the reranker, and a share that leaves room for the neighbour\'s busiest minute, not for its quiet one. When you size a card for two, add up the peaks.',
    'Một server chỉ tính bộ nhớ một lần lúc khởi động thì không thể phản ứng khi hàng xóm phình ra sau đó. Nạn nhân là bên ghi lỗi, còn nguyên nhân nằm ở tiến trình khác. Hai giới hạn đã giải quyết việc này: kích thước batch chặn trên cho reranker, và phần card để chỗ cho lúc bận nhất của hàng xóm chứ không phải lúc rảnh. Khi chia một card cho hai bên, hãy cộng các mức đỉnh.',
  ),
  start: () => {
    const noon = MORNING + 3 * 3_600_000;
    return sit(
      openLab({
        now: noon - 9 * 3_600_000,
        models: [
          { dir: MODEL, repo: 'sampan/Sampan-8B-Instruct-FP8', owner: 'root' },
          { dir: '/srv/models/Sampan-8B-Instruct-AWQ', repo: 'sampan/Sampan-8B-Instruct-AWQ', owner: 'root' },
        ],
        files: {
          '/home/ops/TICKET.md': { owner: 'ops', content: TICKET },
          '/etc/systemd/system/chat.service': CHAT_UNIT,
          '/etc/systemd/system/reranker.service': RERANKER_UNIT,
          [RERANKER_CONFIG]: '# Largest number of documents in one batch\nMAX_BATCH=64\nPORT=8010\n',
          '/opt/reranker/bin/reranker': { content: programFile('reranker'), mode: 0o755 },
          '/opt/reranker/README.md': RERANKER_README,
        },
        prepare: (lab) => {
          const { machine, session, units, world } = lab;
          for (const name of ['reranker', 'chat']) {
            units.enable(name);
            units.start(name);
          }
          session.advance(45_000);
          // The night and the morning were quiet; the last minutes before noon are lived through.
          world.now = noon - 60_000;
          machine.skip(world.now);
          new Traffic(machine, (now) => (now >= noon && now < noon + 120_000 ? NOON : QUIET));
          session.advance(60_000 + 6 * 60_000);
        },
        extra: (lab): Record<string, Command> => {
          const traffic = [...lab.machine.daemons].find((daemon) => daemon instanceof Traffic);
          return {
            ...(traffic ? { 'replay-noon': replay(lab, traffic) } : {}),
            diagnose: diagnosis([
              { id: 'leak', text: L('The chat server leaks memory, and after nine hours the card is full', 'Server chat bị rò rỉ bộ nhớ, và sau chín giờ thì card đầy'), because: L('The chat server takes its memory when it starts, and nvidia-smi shows the same number hour after hour. A leak would also not wait for noon.', 'Server chat lấy bộ nhớ ngay lúc khởi động, và nvidia-smi cho thấy con số không đổi giờ này qua giờ khác. Rò rỉ cũng không chờ tới đúng trưa.') },
              { id: 'cache', text: L('At noon more chats come than the KV cache can hold', 'Buổi trưa có nhiều cuộc chat hơn mức KV cache chứa được'), because: L('A full cache makes requests wait or lose their place, and the log then shows Waiting and Preemptions. It does not end the server. The last line before the end names another reason.', 'Cache đầy thì yêu cầu phải chờ hoặc mất chỗ, và log sẽ ghi Waiting và Preemptions. Điều đó không làm server dừng hẳn. Dòng cuối trước khi nó chết nêu một lý do khác.') },
              { id: 'model', text: L('The model is too big for this card', 'Mô hình quá lớn so với card này'), because: L('Then it would not have started. The weights take 8.4 GiB, and it served the whole morning.', 'Nếu vậy thì nó đã không khởi động được. Trọng số chiếm 8,4 GiB, và nó đã phục vụ suốt buổi sáng.') },
              { id: 'neighbour', right: true, text: L('A neighbour on the card grows with its load, until the chat server finds no room for the buffers of a step', 'Một tiến trình hàng xóm trên card phình ra theo tải, tới khi server chat không còn chỗ cho vùng đệm của một bước'), because: L('The error of the chat names the other process and its memory. The reranker sorts 64 documents at noon instead of 10, and it keeps every byte it has ever taken.', 'Lỗi của server chat nêu đích danh tiến trình kia cùng lượng bộ nhớ của nó. Buổi trưa reranker sắp xếp 64 tài liệu thay vì 10, và nó giữ lại mọi byte đã từng lấy.') },
              { id: 'heat', text: L('The card gets too hot at noon and shuts the server down', 'Buổi trưa card quá nóng và tắt server'), because: L('A hot card lowers its clock and becomes slower. It does not produce an out-of-memory error, and the temperature here is far from any limit.', 'Card nóng sẽ giảm xung nhịp và chậm đi. Nó không sinh ra lỗi hết bộ nhớ, và nhiệt độ ở đây còn xa mọi giới hạn.') },
            ]),
          };
        },
      }),
    );
  },
  objectives: [
    step(
      'find',
      'ticket',
      L('Read the ticket', 'Đọc phiếu yêu cầu'),
      L('It is in `~/TICKET.md`. It also says what both services have to achieve.', 'Nằm trong `~/TICKET.md`. Phiếu cũng nêu mỗi dịch vụ phải đạt được gì.'),
      ['cat TICKET.md'],
      (lab) => hasRead(lab, /Third day in a row/),
    ),
    step(
      'find',
      'last-words',
      L('Find the last words of the chat server before it died', 'Tìm những dòng cuối cùng của server chat trước khi nó chết'),
      L('systemd keeps the log of every run. `journalctl -u chat -p err` shows errors only, and `--since 11:59 --until 12:02` cuts out the minute. Read the whole line: it says how much was asked for, how much was free, and who had the rest.', 'systemd giữ log của mọi lần chạy. `journalctl -u chat -p err` chỉ hiện lỗi, và `--since 11:59 --until 12:02` cắt ra đúng phút đó. Hãy đọc hết dòng lỗi: nó cho biết cần bao nhiêu, còn trống bao nhiêu, và ai giữ phần còn lại.'),
      ['journalctl -u chat -p err'],
      (lab) => knows(lab, 'saw:journal:chat'),
    ),
    step(
      'find',
      'neighbours',
      L('See who holds memory on the card, and how much', 'Xem ai đang giữ bộ nhớ trên card, và bao nhiêu'),
      L('The table at the end of `nvidia-smi` lists processes with their PID and memory. `ps -o pid,user,args -p PID` tells which service a PID belongs to.', 'Bảng cuối của `nvidia-smi` liệt kê các tiến trình kèm PID và bộ nhớ. `ps -o pid,user,args -p PID` cho biết PID thuộc dịch vụ nào.'),
      ['nvidia-smi', 'cat /opt/reranker/README.md', `cat ${RERANKER_CONFIG}`, 'journalctl -u reranker --since 11:59 -n 12'],
      (lab) => knows(lab, 'saw:gpu-user'),
    ),
    step(
      'find',
      'cause',
      L('Say what happens at noon: `diagnose` lists the choices', 'Nêu điều xảy ra lúc trưa: `diagnose` liệt kê các lựa chọn'),
      L('Put two logs side by side, that of the chat and that of its neighbour, and look at the seconds around noon. Which of the two began?', 'Đặt hai log cạnh nhau, của chat và của hàng xóm, rồi nhìn những giây quanh buổi trưa. Bên nào bắt đầu trước?'),
      ['diagnose 4'],
      (lab) => knows(lab, 'diagnosed'),
    ),
    step(
      'repair',
      'room',
      L('Make both services fit on the card even in the busiest minute of both', 'Làm cho cả hai dịch vụ cùng vừa trên card, kể cả khi cả hai đang bận nhất'),
      L(
        'Add up the peaks: the reranker with its largest batch, the share of the chat server, and about 0.4 GiB for the short-lived buffers. The sum has to stay below 22.2 GiB. The README of the reranker has the formula, and both numbers live in files: change them, reload systemd, restart.',
        'Hãy cộng các mức đỉnh: reranker với batch lớn nhất, phần card của server chat, và khoảng 0,4 GiB cho các vùng đệm tạm thời. Tổng phải nằm dưới 22,2 GiB. README của reranker có công thức, và cả hai con số nằm trong tệp: sửa tệp, reload systemd, rồi khởi động lại.',
      ),
      [`sudo sed -i 's/^MAX_BATCH=64/MAX_BATCH=32/' ${RERANKER_CONFIG}`, 'sudo systemctl restart reranker', "sudo sed -i 's/utilization 0.86/utilization 0.78/' /etc/systemd/system/chat.service", 'sudo systemctl daemon-reload', 'sudo systemctl restart chat', 'sleep 35', "journalctl -u chat -n 40 | grep 'KV cache size'"],
      bothFit,
    ),
    step(
      'repair',
      'chats',
      L('Keep the promise of the chat: 48,000 tokens of cache for 24 conversations, and a model with a score of 90 or more', 'Giữ lời hứa của chat: cache 48.000 token cho 24 hội thoại, và mô hình có điểm từ 90 trở lên'),
      L('The log line `GPU KV cache size` has the number. If it is too small, the share is too low. The AWQ model would leave more room, but read its README first.', 'Dòng log `GPU KV cache size` có con số này. Nếu quá nhỏ thì phần card cho chat đang quá thấp. Mô hình AWQ để lại nhiều chỗ hơn, nhưng hãy đọc README của nó trước.'),
      ["journalctl -u chat -n 40 | grep 'KV cache size'"],
      (lab) => {
        const server = chatOf(lab);
        const plan = server && claim(server);
        return server !== undefined && plan !== undefined && plan !== null && plan.tokens >= NEEDED.tokens && server.config.maxSeqs >= NOON.chats && server.maxModelLen >= NOON.prompt + NOON.answer && (server.model?.score ?? 0) >= NEEDED.score;
      },
    ),
    step(
      'repair',
      'search',
      L('Keep the promise of the search: 64 documents within 450 ms', 'Giữ lời hứa của tìm kiếm: 64 tài liệu trong vòng 450 ms'),
      L('A smaller batch saves memory and costs time, because every batch has a fixed part of 25 ms. With batches of 16 a request takes 4 × (25 + 96) = 484 ms.', 'Batch nhỏ hơn tiết kiệm bộ nhớ nhưng tốn thời gian, vì mỗi batch có phần cố định 25 ms. Với batch 16, một yêu cầu mất 4 × (25 + 96) = 484 ms.'),
      ['curl -s localhost:8010/metrics'],
      (lab) => {
        const reranker = rerankerOf(lab.machine);
        return reranker !== null && lab.units.state('reranker').pid === reranker.process.pid && rerankMs(NOON.documents, reranker.maxBatch) <= NEEDED.searchMs;
      },
    ),
    step(
      'repair',
      'replay',
      L('Play the noon traffic back, and get through it without a single failure', 'Phát lại lưu lượng buổi trưa, và đi qua mà không có lỗi nào'),
      L('`replay-noon` restarts both services from their files first, so it also shows whether your change lasts. Each line with FAILED names the promise that broke.', '`replay-noon` khởi động lại cả hai dịch vụ từ tệp cấu hình trước, nên nó cũng cho biết thay đổi của bạn có bền không. Mỗi dòng FAILED chỉ ra lời hứa nào bị phá vỡ.'),
      ['replay-noon'],
      (lab) => knows(lab, 'replay:pass'),
      { final: true },
    ),
  ],
};
