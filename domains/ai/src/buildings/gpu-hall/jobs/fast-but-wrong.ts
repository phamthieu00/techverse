import { L } from '@techverse/i18n';
import { failure, joined, type Command } from '@techverse/practice-room';
import { CATEGORIES, GOLDEN, passes, promptOf } from '../engine/golden';
import { CHAT_TEMPLATES, tokenizerFile } from '../engine/models';
import { readyServers } from '../engine/programs';
import type { VllmServer } from '../engine/vllm';
import { MORNING, openLab, sit, type GpuLab } from '../lab';
import { diagnosis, GPU_PHASES, hasRead, knows, step, type GpuJob } from '../room/job';

const NAME = 'paperboat-chat';
const MODEL = '/srv/models/Sampan-8B-Instruct-FP8';
const OLD = '/srv/models/Junk-7B-Chat';
const UNIT = '/etc/systemd/system/chat.service';
export const PASS = { total: 36, each: 8 };
/** The longest document with its answer, and how many of them at once. */
export const LONGEST = { tokens: 12_288, chats: 6 };

const CHAT_UNIT = `[Unit]
Description=Chat model of Paperboat
After=network-online.target

[Service]
User=vllm
ExecStart=/usr/bin/vllm serve ${MODEL} \\
  --served-model-name ${NAME} \\
  --tokenizer ${OLD} \\
  --chat-template /srv/templates/chat.jinja \\
  --generation-config vllm \\
  --max-model-len 4096
Restart=on-failure
RestartSec=5

[Install]
WantedBy=multi-user.target
`;
const TICKET = `Last night Junk-7B was replaced by Sampan-8B. Since then the chat answers at
once and talks nonsense. All dashboards are green: /health says 200, the
latency is better than ever.

What is known about the new model:

- last week it passed 38 of the 40 house questions on the test machine
- the checksums of its files are right, they arrived whole
- the longest documents of our customers have ${(LONGEST.tokens - 288).toLocaleString('en-US')} tokens, and ${LONGEST.chats} of them
  can come at the same time

What has to hold when you are done:

- ${PASS.total} of the 40 house questions or more, and at least ${PASS.each} of 10 in every group
- the name ${NAME} and port 8000, which the web application uses
- chat.service, so that it is still right after the next restart

  run-evals            asks the 40 questions, as the web application would
  run-evals GROUP      shows every question of facts, rules, format or long
  diagnose             lists what might be behind it, diagnose N answers
`;
const NOTES = `Notes of the change

23:10  Sampan-8B-Instruct-FP8 copied to /srv/models, checksums compared
23:25  chat.service: replaced the path of the model, everything else as before
23:31  restarted, /health answers 200, went to bed
`;

const chatOf = (lab: GpuLab): VllmServer | undefined => readyServers(lab.machine).find((server) => server.api.pid === lab.units.state('chat').pid && !lab.units.isStale('chat') && server.names.includes(NAME) && server.config.port === 8000);

const runEvals =
  (lab: GpuLab): Command =>
  (ctx, args) => {
    const [group] = args;
    if (group !== undefined && !(CATEGORIES as readonly string[]).includes(group)) return failure(`run-evals: no group '${group}', there are ${CATEGORIES.join(', ')}`);
    const [server] = readyServers(lab.machine);
    const key = server?.config.keys[0];
    const asked = GOLDEN.filter((golden) => group === undefined || golden.category === group);
    const lines: string[] = [];
    const right = new Map<string, number>(CATEGORIES.map((category) => [category, 0]));
    const shown = new Set<string>();
    const brief = (text: string) => JSON.stringify(text.length > 110 ? `${text.slice(0, 107)}...` : text);
    for (const golden of asked) {
      const reach = lab.machine.reach(ctx.host, 'gpu-1', 8000);
      if (!reach.ok) return failure(`run-evals: gpu-1:8000 does not answer (${reach.error}). Is chat.service ready? journalctl -u chat -n 20`);
      const messages = [...(golden.system === null ? [] : [{ role: 'system', content: golden.system }]), { role: 'user', content: promptOf(golden) }];
      const reply = reach.listener.handle({ method: 'POST', path: '/v1/chat/completions', headers: { 'content-type': 'application/json', ...(key !== undefined ? { authorization: `Bearer ${key}` } : {}) }, from: ctx.host.ip, body: JSON.stringify({ model: NAME, messages, max_tokens: 120 }) });
      const body = JSON.parse(reply.body) as { choices?: { message: { content: string }; finish_reason: string }[]; error?: { message: string } };
      const choice = body.choices?.[0];
      const good = choice !== undefined && passes(golden, choice.message.content);
      if (good) right.set(golden.category, (right.get(golden.category) ?? 0) + 1);
      if (group === undefined && (good || shown.has(golden.category))) continue;
      shown.add(golden.category);
      lines.push(`  ${good ? 'ok    ' : 'FAILED'}  ${golden.id.padEnd(9)} ${golden.question}`);
      if (!good) lines.push(`                    wanted  ${brief(golden.expected)}`, choice ? `                    got     ${brief(choice.message.content)}  finish_reason=${choice.finish_reason}` : `                    got     HTTP ${reply.status}: ${body.error?.message ?? 'no message'}`);
    }
    if (group !== undefined) return { out: joined([...lines, '', `${group}: ${right.get(group)} of ${asked.length}`]) };
    const total = [...right.values()].reduce((sum, count) => sum + count, 0);
    const passed = total >= PASS.total && [...right.values()].every((count) => count >= PASS.each);
    lab.world.facts.add('evals');
    if (passed && chatOf(lab)) lab.world.facts.add('evals:pass');
    return { out: joined([...CATEGORIES.map((category) => `${category.padEnd(8)} ${String(right.get(category)).padStart(2)} of 10`), `total    ${total} of 40, wanted ${PASS.total}`, ...(lines.length > 0 ? ['', 'The first failure of each group:', ...lines] : [])]), code: passed ? 0 : 1 };
  };

const causes: Command = diagnosis([
  { id: 'weights', text: L('The weights were damaged while they were copied', 'Trọng số bị hỏng trong lúc sao chép'), because: L('The checksums are right, and damaged weights would not come out as whole pieces of words from another vocabulary.', 'Checksum đúng, và trọng số hỏng không sinh ra những mẩu từ nguyên vẹn của một bộ từ vựng khác.') },
  { id: 'fp8', text: L('FP8 is too coarse for this model, it needs BF16', 'FP8 quá thô với mô hình này, nó cần BF16'), because: L('The same FP8 files passed 38 of 40 questions last week. Quantization costs points, it does not turn sentences into salad.', 'Chính các tệp FP8 này đã đạt 38 trên 40 câu tuần trước. Lượng tử hoá làm mất vài điểm, chứ không biến câu văn thành mớ từ lộn xộn.') },
  { id: 'load', text: L('The server is overloaded and cuts answers short', 'Server quá tải và cắt ngắn câu trả lời'), because: L('One question at a time gets the same nonsense, and the latency is good. A busy server is late, it is not confused.', 'Hỏi từng câu một vẫn nhận về thứ vô nghĩa, và độ trễ thì tốt. Server bận sẽ trả lời muộn chứ không nói lộn xộn.') },
  { id: 'card', text: L('The memory of the card has bit errors', 'Bộ nhớ của card bị lỗi bit'), because: L('The A10 has ECC, and nvidia-smi counts zero uncorrected errors.', 'A10 có ECC, và nvidia-smi đếm được không lỗi nào chưa sửa.') },
  { id: 'settings', right: true, text: L('The new model runs with settings that were made for the old one', 'Mô hình mới đang chạy với những cấu hình làm cho mô hình cũ'), because: L('Only the path of the model was changed. Everything a server puts around the weights still comes from Junk-7B: how text becomes numbers, how a conversation is written down, how a token is drawn, how long a prompt may be.', 'Chỉ có đường dẫn của mô hình được đổi. Mọi thứ server đặt quanh trọng số vẫn là của Junk-7B: chữ biến thành số thế nào, hội thoại được viết ra thế nào, token được chọn thế nào, prompt được dài bao nhiêu.') },
]);

export const fastButWrong: GpuJob = {
  id: 'fast-but-wrong',
  scored: true,
  phases: GPU_PHASES,
  brief: L(
    'Last night a new model went live. It answers faster than the old one, every dashboard is green, and every answer is nonsense. Last week the same files answered 38 of 40 questions well. Find out what stands between the model and its answers.',
    'Tối qua một mô hình mới đã lên thay. Nó trả lời nhanh hơn mô hình cũ, mọi bảng theo dõi đều xanh, và câu trả lời nào cũng vô nghĩa. Tuần trước chính các tệp ấy trả lời tốt 38 trên 40 câu. Hãy tìm xem thứ gì đang chen giữa mô hình và câu trả lời của nó.',
  ),
  handover: L('You know where to look. There is more than one thing to put right, and each repair uncovers the next symptom. Ask the 40 questions again after every change.', 'Bạn đã biết phải nhìn vào đâu. Có nhiều hơn một chỗ cần sửa, và mỗi lần sửa sẽ làm lộ ra triệu chứng tiếp theo. Hãy hỏi lại 40 câu sau mỗi thay đổi.'),
  debrief: L(
    'Health checks and latency say that a server answers, not that it answers well. The four faults had four faces: a wrong tokenizer gives pieces of words, a wrong chat template gives an answer that never ends, sampling that is too hot gives small slips here and there, and a context that is too short gives an honest 400. A small set of questions with known answers tells them apart in a minute. Run it after every change, before the traffic is switched over.',
    'Health check và độ trễ cho biết server có trả lời, chứ không cho biết nó trả lời đúng. Bốn lỗi có bốn khuôn mặt: sai tokenizer cho ra những mẩu từ vụn, sai chat template cho ra câu trả lời không bao giờ kết thúc, lấy mẫu quá nóng gây ra vài lỗi nhỏ rải rác, còn ngữ cảnh quá ngắn thì trả về lỗi 400 rõ ràng. Một bộ câu hỏi nhỏ đã biết đáp án phân biệt được chúng trong một phút. Hãy chạy nó sau mỗi thay đổi, trước khi chuyển lưu lượng sang.',
  ),
  start: () =>
    sit(
      openLab({
        models: [{ dir: MODEL, repo: 'sampan/Sampan-8B-Instruct-FP8', owner: 'root' }],
        files: {
          '/home/ops/TICKET.md': { owner: 'ops', content: TICKET },
          '/srv/models/NOTES.txt': NOTES,
          [UNIT]: CHAT_UNIT,
          '/srv/templates/chat.jinja': CHAT_TEMPLATES.junk,
          [`${OLD}/tokenizer.json`]: tokenizerFile('junk'),
          [`${OLD}/README.md`]: 'Weights removed on 28 December to save space. Vocabulary of 32,000 tokens, turns marked with [INST].\n',
        },
        prepare: ({ machine, session, units, world }) => {
          world.now = MORNING - 9.5 * 3_600_000;
          machine.skip(world.now);
          units.enable('chat');
          units.start('chat');
          session.advance(45_000);
          world.now = MORNING;
          machine.skip(MORNING);
        },
        extra: (lab): Record<string, Command> => ({ 'run-evals': runEvals(lab), diagnose: causes }),
      }),
    ),
  objectives: [
    step(
      'find',
      'ticket',
      L('Read the ticket', 'Đọc phiếu yêu cầu'),
      L('It is in `~/TICKET.md`, and it says what has been ruled out already.', 'Nằm trong `~/TICKET.md`, và phiếu cũng nói những gì đã được loại trừ.'),
      ['cat TICKET.md'],
      (lab) => hasRead(lab, /Junk-7B was replaced/),
    ),
    step(
      'find',
      'symptoms',
      L('Ask the 40 house questions and read what comes back', 'Hỏi 40 câu của công ty và đọc những gì trả về'),
      L('`run-evals` prints a score for each group and the first failure in it. Compare the shape of the failures, not only the numbers.', '`run-evals` in điểm của từng nhóm và lỗi đầu tiên trong nhóm. Hãy so hình dạng của các lỗi, đừng chỉ nhìn con số.'),
      ['run-evals'],
      (lab) => knows(lab, 'evals'),
    ),
    step(
      'find',
      'cause',
      L('Say what is behind the nonsense: `diagnose` lists the choices', 'Nêu điều đứng sau những câu vô nghĩa: `diagnose` liệt kê các lựa chọn'),
      L('What was changed last night, and what was not? `/srv/models/NOTES.txt` and `systemctl cat chat` answer that together.', 'Tối qua cái gì đã được đổi, và cái gì thì không? `/srv/models/NOTES.txt` và `systemctl cat chat` cùng nhau trả lời câu này.'),
      ['cat /srv/models/NOTES.txt', 'systemctl cat chat', 'diagnose 5'],
      (lab) => knows(lab, 'diagnosed'),
    ),
    step(
      'repair',
      'words',
      L('Get whole words back: the answers have to be language again', 'Lấy lại những từ nguyên vẹn: câu trả lời phải là ngôn ngữ trở lại'),
      L('The model writes token numbers, and a file turns numbers into text. Each model has its own, in its own directory, and the server takes that one when nobody names another. After an edit: `daemon-reload`, `restart`, and half a minute of patience.', 'Mô hình viết ra số hiệu token, và một tệp biến số thành chữ. Mỗi mô hình có tệp riêng, nằm trong thư mục của nó, và server sẽ dùng tệp đó khi không ai chỉ định tệp khác. Sau khi sửa: `daemon-reload`, `restart`, và chờ nửa phút.'),
      [`sudo sed -i '/--tokenizer/d' ${UNIT}`, 'sudo systemctl daemon-reload', 'sudo systemctl restart chat', 'sleep 35', 'run-evals'],
      (lab) => chatOf(lab)?.setup(null, undefined).tokenizer === true,
    ),
    step(
      'repair',
      'end',
      L('Make an answer end when it is finished, and not go on with a conversation of its own', 'Làm cho câu trả lời dừng khi đã xong, thay vì tự viết tiếp cả cuộc hội thoại'),
      L('Look at the marks at the end of a failed answer. Compare `/srv/templates/chat.jinja` with `chat_template.jinja` in the directory of the model.', 'Hãy nhìn những dấu ở cuối một câu trả lời lỗi. So `/srv/templates/chat.jinja` với `chat_template.jinja` trong thư mục của mô hình.'),
      [`cat /srv/templates/chat.jinja ${MODEL}/chat_template.jinja`, `sudo sed -i '/--chat-template/d' ${UNIT}`, 'sudo systemctl daemon-reload', 'sudo systemctl restart chat', 'sleep 35', 'run-evals'],
      (lab) => chatOf(lab)?.setup(null, undefined).template === true,
    ),
    step(
      'repair',
      'steady',
      L('Make the small slips rare: the server has to draw tokens as carefully as on the test machine', 'Làm cho các lỗi vặt trở nên hiếm: server phải chọn token cẩn thận như trên máy thử'),
      L('The questions name no temperature, so the server decides. `generation_config.json` of the model has the advice of its makers, and one flag tells the server to ignore it.', 'Các câu hỏi không nêu temperature nên server tự quyết. `generation_config.json` của mô hình có lời khuyên từ người làm ra nó, và một cờ đang bảo server bỏ qua tệp này.'),
      [`cat ${MODEL}/generation_config.json`, `sudo sed -i '/--generation-config/d' ${UNIT}`, 'sudo systemctl daemon-reload', 'sudo systemctl restart chat', 'sleep 35', 'run-evals long'],
      (lab) => {
        const server = chatOf(lab);
        return server !== undefined && server.defaultTemperature() <= 0.3;
      },
    ),
    step(
      'repair',
      'long',
      L('Accept the longest documents, and keep six of them in the cache at once', 'Nhận được những tài liệu dài nhất, và giữ được sáu tài liệu như vậy trong cache cùng lúc'),
      L('The error of the long questions names the limit. A document and its answer need 12,288 tokens. Without any limit the server reserves the 131,072 tokens the model could read, and does not start: the log says how much would fit.', 'Lỗi của các câu hỏi dài nêu rõ giới hạn. Một tài liệu cùng câu trả lời cần 12.288 token. Nếu bỏ hẳn giới hạn, server đòi chỗ cho đủ 131.072 token mà mô hình đọc được, và không khởi động nổi: log cho biết bao nhiêu thì vừa.'),
      [`sudo sed -i 's/--max-model-len 4096/--max-model-len 16384/' ${UNIT}`, 'sudo systemctl daemon-reload', 'sudo systemctl restart chat', 'sleep 35', "journalctl -u chat -n 40 | grep 'KV cache size'"],
      (lab) => {
        const server = chatOf(lab);
        return server !== undefined && server.maxModelLen >= LONGEST.tokens && (server.plan?.tokens ?? 0) >= LONGEST.tokens * LONGEST.chats;
      },
    ),
    step(
      'repair',
      'proof',
      L('Pass the house questions: 36 of 40, and 8 of 10 in every group', 'Vượt qua bộ câu hỏi của công ty: 36 trên 40, và 8 trên 10 ở mỗi nhóm'),
      L('`run-evals` once more. `run-evals GROUP` shows every question of a group that is still too low.', 'Chạy `run-evals` lần nữa. `run-evals NHÓM` cho xem từng câu của nhóm vẫn còn thấp điểm.'),
      ['run-evals'],
      (lab) => knows(lab, 'evals:pass'),
      { final: true },
    ),
  ],
};
