import { L } from '@techverse/i18n';
import type { BenchResult } from '../commands/bench';
import { GIB } from '../engine/hardware';
import { kvBytesPerToken, MEDIUM_SHAPE, weightBytes } from '../engine/models';
import { readyServers } from '../engine/programs';
import type { VllmServer } from '../engine/vllm';
import { openLab, sit, type GpuLab } from '../lab';
import { GPU_PHASES, hasRead, step, type GpuJob } from '../room/job';

/** What the two teams ask for. The files of the learner say the same. */
export const CHAT = { requests: 16, prompt: 3600, answer: 400, score: 90 };
export const ANALYST = { requests: 6, prompt: 7000, answer: 1000, score: 95 };
const need = (team: typeof CHAT): number => team.requests * (team.prompt + team.answer);

const REPOS = ['sampan/Sampan-8B-Instruct', 'sampan/Sampan-8B-Instruct-FP8', 'sampan/Sampan-8B-Instruct-AWQ', 'sampan/Sampan-30B-Instruct-FP8', 'sampan/Sampan-30B-Instruct-AWQ'];
const at = (repo: string): string => `/srv/models/${repo.split('/')[1]}`;

const REQUIREMENTS = `Two teams, two cards (24 GB each), models in /srv/models.

1. Chat team: one card, port 8000
   - ${CHAT.requests} conversations at the same time, each up to ${CHAT.prompt} tokens in and ${CHAT.answer} out
   - no request may lose its place in the cache (no preemptions)
   - a model that answers at least ${CHAT.score} % of the house questions
   - the other card stays free

2. Analysts (later): both cards, port 8001
   - ${ANALYST.requests} long documents at the same time, each ${ANALYST.prompt} tokens in and ${ANALYST.answer} out
   - no preemptions
   - at least ${ANALYST.score} % of the house questions

Each model directory has a README.md with its size and its score.
Numbers for the sum: a token in the KV cache takes
   2 (key and value) x layers x key/value heads x head size x 2 bytes
and config.json has all of them.
`;

/** `weights = 14.9` and `cache: 8.8` both count. */
function estimate(lab: GpuLab, name: string): number {
  const { fs } = lab.host;
  const path = '/home/ops/estimate.txt';
  const match = fs.exists(path) ? new RegExp(`${name}\\D*?(\\d+(?:\\.\\d+)?)`, 'i').exec(fs.read(path)) : null;
  return match ? Number(match[1]) : NaN;
}
const near = (value: number, wanted: number): boolean => Math.abs(value - wanted) <= wanted * 0.03;

const fits = (server: VllmServer, team: typeof CHAT): boolean => (server.plan?.tokens ?? 0) >= need(team) && server.maxModelLen >= team.prompt + team.answer && server.config.maxSeqs >= team.requests;
const serving = (lab: GpuLab, team: typeof CHAT, cards: number): VllmServer | undefined => readyServers(lab.machine).find((server) => server.config.cards === cards && fits(server, team) && (server.model?.score ?? 0) >= team.score);
const passed = (lab: GpuLab, team: typeof CHAT, server: VllmServer | undefined): boolean =>
  server !== undefined &&
  lab.benches.some((bench: BenchResult) => bench.server === server && bench.concurrency >= team.requests && bench.input >= team.prompt && bench.output >= team.answer && bench.completed >= 2 * team.requests && bench.failed === 0 && bench.preemptions === 0);

export const fitTheModel: GpuJob = {
  id: 'fit-the-model',
  scored: false,
  phases: GPU_PHASES,
  brief: L(
    'Two teams want a model on this machine, and neither of the obvious choices fits. Work out the memory first, then choose format, context length and cards, and prove with a load test that the promise holds.',
    'Hai nhóm muốn có mô hình trên máy này, và những lựa chọn hiển nhiên đều không vừa. Hãy tính bộ nhớ trước, rồi chọn định dạng, độ dài ngữ cảnh và số card, và chứng minh bằng bài thử tải rằng lời hứa được giữ.',
  ),
  handover: L('You know what has to fit. Now choose, start and measure.', 'Bạn đã biết thứ gì phải vừa. Giờ hãy chọn, chạy và đo.'),
  debrief: L(
    'Weights, cache and runtime share one card, so every choice moves the others. Fewer bits per weight gave the chat team 88,000 tokens of cache instead of 41,000. For the analysts, two cards held weights that one could not, and a smaller number of sequences gave the last gigabyte. A server that starts proves nothing: the load test without preemptions does.',
    'Trọng số, cache và runtime cùng chia một card, nên mỗi lựa chọn đều kéo theo những thứ khác. Giảm số bit cho mỗi trọng số cho nhóm chat 88.000 token cache thay vì 41.000. Với nhóm phân tích, hai card chứa được phần trọng số mà một card không chứa nổi, và giảm số chuỗi tối đa cho thêm gigabyte cuối cùng. Server khởi động được chưa chứng minh điều gì: bài thử tải không có preemption mới chứng minh.',
  ),
  start: () => sit(openLab({ cards: 2, models: REPOS.map((repo) => ({ dir: at(repo), repo, owner: 'root' })), files: { '/home/ops/REQUIREMENTS.md': { owner: 'ops', content: REQUIREMENTS } } })),
  objectives: [
    step(
      'look',
      'requirements',
      L('Read what the two teams need', 'Đọc xem hai nhóm cần gì'),
      L('It is in `~/REQUIREMENTS.md`.', 'Nằm trong `~/REQUIREMENTS.md`.'),
      ['cat REQUIREMENTS.md'],
      (lab) => hasRead(lab, /Two teams, two cards/),
    ),
    step(
      'look',
      'choices',
      L('Compare the models on the disk: format, size and score', 'So sánh các mô hình trên ổ đĩa: định dạng, kích thước và điểm'),
      L('Each directory in `/srv/models` has a README.md. A loop reads them all: `for m in $(ls /srv/models); do …; done`. Read at least the three with 8B in their names.', 'Mỗi thư mục trong `/srv/models` có một README.md. Một vòng lặp đọc hết: `for m in $(ls /srv/models); do …; done`. Hãy đọc ít nhất ba mô hình có 8B trong tên.'),
      ['du -sh /srv/models/*', "for m in $(ls /srv/models | tr -d /); do grep -E '^(#|weights|house)' /srv/models/$m/README.md; done"],
      (lab) => REPOS.slice(0, 3).every((repo) => [...lab.world.facts].some((fact) => fact === `read:gpu-1:${at(repo)}/README.md` || fact === `read:gpu-1:${at(repo)}/config.json`)),
    ),
    step(
      'look',
      'estimate',
      L('Work out in GiB: the weights of Sampan-8B-Instruct, and the KV cache the chat team needs. Write them to ~/estimate.txt as `weights = …` and `cache = …`', 'Tính theo GiB: trọng số của Sampan-8B-Instruct, và KV cache mà nhóm chat cần. Ghi vào ~/estimate.txt dạng `weights = …` và `cache = …`'),
      L(
        'Weights: the size in the README divided by 1024³. Cache: 2 × 36 layers × 8 heads × 128 × 2 bytes = 147,456 bytes for a token, times 16 conversations of 4,000 tokens. `python3 -c "print(…)"` does the sum.',
        'Trọng số: kích thước trong README chia cho 1024³. Cache: 2 × 36 layer × 8 head × 128 × 2 byte = 147.456 byte cho một token, nhân với 16 hội thoại 4.000 token. `python3 -c "print(…)"` tính giúp bạn.',
      ),
      ['python3 -c "print(15.99e9 / 1024**3)"', 'python3 -c "print(16 * 4000 * 2 * 36 * 8 * 128 * 2 / 1024**3)"', "printf 'weights = 14.89\\ncache = 8.79\\n' > estimate.txt"],
      (lab) => near(estimate(lab, 'weights'), weightBytes(MEDIUM_SHAPE, 'bf16') / GIB) && near(estimate(lab, 'cache'), (need(CHAT) * kvBytesPerToken(MEDIUM_SHAPE)) / GIB),
    ),
    step(
      'look',
      'see-it-fail',
      L('Start Sampan-8B-Instruct without any option and read why it gives up', 'Chạy Sampan-8B-Instruct không kèm tuỳ chọn nào và đọc xem vì sao nó bỏ cuộc'),
      L('Start it in front, without `&`: the reason stands at the end. The model allows a context of 131,072 tokens, and the server must be able to hold at least one request of that length.', 'Chạy ở phía trước, không có `&`: lý do nằm ở cuối. Mô hình cho phép ngữ cảnh 131.072 token, và server phải chứa được ít nhất một yêu cầu dài như vậy.'),
      [`vllm serve ${at(REPOS[0])}`],
      (lab) => lab.jobs.some((job) => job.ended === 1),
    ),
    step(
      'build',
      'chat-server',
      L('Serve the chat team on one card: 16 × 4,000 tokens of cache, a score of 90 or more, and nothing on the other card', 'Phục vụ nhóm chat trên một card: cache 16 × 4.000 token, điểm từ 90 trở lên, và không dùng gì trên card còn lại'),
      L(
        'With 16 bits per weight, about 5.6 GiB remain for the cache, and the team needs 8.8. A shorter context lets the server start, but it does not make the cache bigger. Fewer bits per weight do. Then compare the scores: the smallest file is not always good enough.',
        'Với 16 bit mỗi trọng số, chỉ còn khoảng 5,6 GiB cho cache, trong khi nhóm cần 8,8. Ngữ cảnh ngắn hơn giúp server khởi động được, nhưng không làm cache lớn thêm. Giảm số bit cho mỗi trọng số thì có. Sau đó so điểm: tệp nhỏ nhất chưa chắc đã đủ tốt.',
      ),
      [`vllm serve ${at(REPOS[1])} --max-model-len 8192 > chat.log 2>&1 &`, 'sleep 35', "grep 'KV cache size' chat.log"],
      (lab) => serving(lab, CHAT, 1) !== undefined && lab.machine.cards.filter((_, card) => lab.machine.used(card) > 0).length === 1,
    ),
    step(
      'build',
      'chat-proof',
      L('Prove it: a load test with 16 requests at a time, 3,600 tokens in and 400 out, and no preemption', 'Chứng minh: bài thử tải 16 yêu cầu cùng lúc, 3.600 token vào và 400 token ra, không có preemption'),
      L('`vllm bench serve` with `--max-concurrency`, `--random-input-len`, `--random-output-len` and at least 32 prompts. Afterwards `/metrics` has the line `vllm:num_preemptions_total`.', '`vllm bench serve` với `--max-concurrency`, `--random-input-len`, `--random-output-len` và ít nhất 32 prompt. Sau đó xem dòng `vllm:num_preemptions_total` trong `/metrics`.'),
      ['vllm bench serve --max-concurrency 16 --num-prompts 48 --random-input-len 3600 --random-output-len 400', "curl -s localhost:8000/metrics | grep '^vllm:num_preemptions'"],
      (lab) => passed(lab, CHAT, serving(lab, CHAT, 1)),
    ),
    step(
      'build-more',
      'analyst-server',
      L('The chat pilot is over and the analysts get both cards. Serve them: 6 × 8,000 tokens of cache and a score of 95 or more', 'Đợt thử chat đã xong và nhóm phân tích được dùng cả hai card. Hãy phục vụ họ: cache 6 × 8.000 token và điểm từ 95 trở lên'),
      L(
        'Stop the first server, or its memory is missing. `--tensor-parallel-size 2` puts half of every matrix on each card. If the cache stays a little too small, think of what the runtime prepares: CUDA graphs for up to 256 sequences, while 6 requests come.',
        'Hãy dừng server thứ nhất, nếu không sẽ thiếu bộ nhớ. `--tensor-parallel-size 2` đặt một nửa của mỗi ma trận lên từng card. Nếu cache vẫn hơi thiếu, hãy nghĩ tới thứ runtime chuẩn bị sẵn: CUDA graph cho tới 256 chuỗi, trong khi chỉ có 6 yêu cầu.',
      ),
      ['pkill vllm', 'sleep 3', `vllm serve ${at(REPOS[3])} --port 8001 --tensor-parallel-size 2 --max-model-len 8192 --max-num-seqs 8 > analysts.log 2>&1 &`, 'sleep 50', "grep 'KV cache size' analysts.log", 'nvidia-smi'],
      (lab) => serving(lab, ANALYST, 2) !== undefined,
    ),
    step(
      'build-more',
      'analyst-proof',
      L('Prove it: 6 requests at a time, 7,000 tokens in and 1,000 out, and no preemption', 'Chứng minh: 6 yêu cầu cùng lúc, 7.000 token vào và 1.000 token ra, không có preemption'),
      L('The same command as before, with other lengths and with `--port 8001`. Twelve prompts are enough.', 'Vẫn lệnh như trước, với độ dài khác và `--port 8001`. Mười hai prompt là đủ.'),
      ['vllm bench serve --port 8001 --max-concurrency 6 --num-prompts 12 --random-input-len 7000 --random-output-len 1000'],
      (lab) => passed(lab, ANALYST, serving(lab, ANALYST, 2)),
    ),
  ],
};
