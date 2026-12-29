import { L } from '@techverse/i18n';
import { firewallVerdict } from '@techverse/practice-room';
import { adapterFiles, MEDIUM_SHAPE } from '../engine/models';
import { readyServers } from '../engine/programs';
import type { VllmServer } from '../engine/vllm';
import { openLab, sit, type GpuLab } from '../lab';
import { GPU_PHASES, hasRead, knows, step, type GpuJob } from '../room/job';

const MODEL = '/srv/models/Sampan-8B-Instruct-FP8';
const ADAPTER = '/srv/adapters/paperboat-support';
const NAME = 'paperboat-chat';
/** Another machine in the same network, with no business here. */
const STRANGER = '10.30.0.77';

const REQUIREMENTS = `The chat model goes live today. What the server has to be:

- the model in ${MODEL}, offered as ${NAME}, on port 8000
- a service that starts with the machine, comes back after a crash,
  and does not run as root (the account vllm is there for it)
- the LoRA adapter in ${ADAPTER} beside it, as paperboat-support
- an API key of at least 16 characters, which no other account can read:
  not in a file open to all, not on the command line
- port 8000 reachable from app-1 (10.30.0.21) and monitor-1 (10.30.0.31),
  and from no other machine. SSH stays open for everybody.

systemd or a container with a restart policy, as you like. Containers cannot
see the card yet: the NVIDIA toolkit was installed this morning, and nobody
has told Docker about it.
`;

interface Live {
  server: VllmServer;
  managed: 'unit' | 'container';
}

/** The server that runs as somebody else's child, not as a job of a shell. */
function live(lab: GpuLab): Live | null {
  for (const server of readyServers(lab.machine)) {
    if (!server.model?.dir.endsWith('/Sampan-8B-Instruct-FP8') || !server.names.includes(NAME)) continue;
    const unit = lab.units.names.find((name) => lab.units.state(name).active === 'active' && lab.units.state(name).pid === server.api.pid);
    const definition = unit ? lab.units.get(unit) : null;
    if (unit && definition && lab.units.isEnabled(unit) && ['always', 'on-failure'].includes(definition.restart) && definition.user !== 'root') return { server, managed: 'unit' };
    const container = lab.docker.containers.find((entry) => entry.program?.pid === server.api.pid);
    if (container && ['always', 'unless-stopped'].includes(container.spec.restart)) return { server, managed: 'container' };
  }
  return null;
}

const reaches = (lab: GpuLab, from: string, server: VllmServer): boolean =>
  lab.machine.listeners.some((entry) => entry.pid === server.api.pid && entry.port === 8000 && (entry.address === '0.0.0.0' || entry.address === lab.host.ip) && (entry.aroundFirewall || firewallVerdict(lab.host, from, 8000) === 'pass'));

/** Files that any account of the machine can read and that hold the key. */
function leaks(lab: GpuLab, key: string): boolean {
  const nobody = { name: 'nobody', uid: 65_534, groups: [] };
  for (const [path, node] of lab.host.fs.walk('/', nobody)) if (node.type === 'file' && node.content.includes(key) && lab.host.fs.can(path, nobody, 'read')) return true;
  return [...lab.machine.processes.values()].some((entry) => entry.command.includes(key));
}

const UNIT = `sudo tee /etc/systemd/system/vllm.service > /dev/null <<'EOF'
[Unit]
Description=Chat model
After=network-online.target

[Service]
User=vllm
EnvironmentFile=/etc/vllm.env
ExecStart=/usr/bin/vllm serve ${MODEL} --served-model-name ${NAME} \\
  --max-model-len 16384 --port 8000 \\
  --enable-lora --max-lora-rank 32 --lora-modules paperboat-support=${ADAPTER}
Restart=on-failure
RestartSec=5

[Install]
WantedBy=multi-user.target
EOF`;

export const productionServer: GpuJob = {
  id: 'production-server',
  scored: false,
  phases: GPU_PHASES,
  brief: L(
    'Until now the chat model ran in somebody\'s terminal. Today it becomes a service that other machines depend on: it starts by itself, keeps its key secret, lets in only those who need it, and serves a LoRA adapter beside the base model.',
    'Cho tới nay mô hình chat vẫn chạy trong terminal của ai đó. Hôm nay nó trở thành một dịch vụ mà các máy khác phụ thuộc vào: tự khởi động, giữ kín khoá, chỉ cho những máy cần thiết truy cập, và phục vụ một LoRA adapter bên cạnh mô hình gốc.',
  ),
  handover: L('Now build the service. The steps hold only as long as they stay true, so a later change can undo an earlier one.', 'Giờ hãy dựng dịch vụ. Mỗi bước chỉ được tính khi vẫn còn đúng, nên một thay đổi về sau có thể làm hỏng bước trước đó.'),
  debrief: L(
    'The model is the smallest part of this job. An account of its own, a key in a file that only root reads, a firewall that names its guests, a limit for the rank of adapters, and a restart that nobody has to trigger: that is what separates a server from a program in a terminal. Remember that /metrics and /health answer without a key, which is one more reason for the firewall.',
    'Mô hình là phần nhỏ nhất của công việc này. Một tài khoản riêng, khoá nằm trong tệp chỉ root đọc được, tường lửa chỉ đích danh khách được vào, giới hạn rank cho adapter, và khởi động lại mà không cần ai bấm: đó là khác biệt giữa một server và một chương trình trong terminal. Hãy nhớ /metrics và /health trả lời mà không cần khoá, thêm một lý do để có tường lửa.',
  ),
  start: () =>
    sit(
      openLab({
        models: [{ dir: MODEL, repo: 'sampan/Sampan-8B-Instruct-FP8', owner: 'root' }],
        files: {
          '/home/ops/REQUIREMENTS.md': { owner: 'ops', content: REQUIREMENTS },
          ...Object.fromEntries(Object.entries(adapterFiles('sampan/Sampan-8B-Instruct', 32, MEDIUM_SHAPE)).map(([name, file]) => [`${ADAPTER}/${name}`, file])),
        },
        prepare: (lab) => {
          // The toolkit came after Docker had started, so Docker does not know it yet.
          lab.docker.knowsCards = false;
        },
      }),
    ),
  objectives: [
    step(
      'look',
      'requirements',
      L('Read what the server has to be', 'Đọc xem server phải đạt những gì'),
      L('It is in `~/REQUIREMENTS.md`.', 'Nằm trong `~/REQUIREMENTS.md`.'),
      ['cat REQUIREMENTS.md'],
      (lab) => hasRead(lab, /The chat model goes live today/),
    ),
    step(
      'look',
      'container',
      L('Make a container see the card, and let it print nvidia-smi', 'Làm cho container nhìn thấy card, và để nó in ra nvidia-smi'),
      L(
        'Try `docker run --rm --gpus all ubuntu nvidia-smi` first and read the error. Docker looks for the toolkit when it starts. `sudo nvidia-ctk runtime configure --runtime=docker` writes the runtime into the file of Docker, and then Docker has to be restarted.',
        'Hãy thử `docker run --rm --gpus all ubuntu nvidia-smi` trước và đọc lỗi. Docker tìm bộ toolkit lúc nó khởi động. `sudo nvidia-ctk runtime configure --runtime=docker` ghi runtime vào tệp cấu hình của Docker, rồi Docker cần được khởi động lại.',
      ),
      ['docker run --rm --gpus all ubuntu nvidia-smi', 'sudo nvidia-ctk runtime configure --runtime=docker', 'sudo systemctl restart docker', 'docker run --rm --gpus all ubuntu nvidia-smi'],
      (lab) => knows(lab, 'saw:gpu-in-container'),
    ),
    step(
      'look',
      'adapter',
      L('Look at the adapter: for which base model was it trained, and what is its rank?', 'Xem adapter: nó được huấn luyện cho mô hình gốc nào, và rank là bao nhiêu?'),
      L(`Both stand in \`${ADAPTER}/adapter_config.json\`, as \`base_model_name_or_path\` and \`r\`. The server accepts a rank of 16 unless you say otherwise.`, `Cả hai nằm trong \`${ADAPTER}/adapter_config.json\`, ở \`base_model_name_or_path\` và \`r\`. Nếu bạn không nói gì, server chỉ nhận rank tới 16.`),
      [`cat ${ADAPTER}/adapter_config.json`],
      (lab) => hasRead(lab, /"peft_type"/),
    ),
    step(
      'build',
      'service',
      L('Run the model as a service: started with the machine, restarted after a crash, and not as root', 'Chạy mô hình thành dịch vụ: khởi động cùng máy, tự chạy lại sau sự cố, và không chạy bằng root'),
      L(
        'Write `/etc/systemd/system/vllm.service` with `User=`, `ExecStart=`, `Restart=` and an `[Install]` section, then `daemon-reload` and `enable --now`. The start needs about half a minute; `journalctl -u vllm` shows how far it is. With Docker, `--restart unless-stopped` does the same work.',
        'Viết `/etc/systemd/system/vllm.service` có `User=`, `ExecStart=`, `Restart=` và phần `[Install]`, rồi `daemon-reload` và `enable --now`. Khởi động mất khoảng nửa phút; `journalctl -u vllm` cho biết đã tới đâu. Với Docker, `--restart unless-stopped` làm việc tương tự.',
      ),
      ['echo "VLLM_API_KEY=$(openssl rand -hex 24)" | sudo tee /etc/vllm.env > /dev/null', 'sudo chmod 600 /etc/vllm.env', ...UNIT.split('\n'), 'sudo systemctl daemon-reload', 'sudo systemctl enable --now vllm', 'sleep 45', 'systemctl status vllm'],
      (lab) => live(lab) !== null,
    ),
    step(
      'build',
      'key',
      L('Protect the API with a key that no other account of the machine can read', 'Bảo vệ API bằng một khoá mà không tài khoản nào khác trên máy đọc được'),
      L(
        'The server reads `VLLM_API_KEY` from its environment. `EnvironmentFile=` points to a file, and systemd reads it as root, so mode 600 is enough. A key after `--api-key` shows up in `ps aux` for everybody, and a unit file is open to all accounts.',
        'Server đọc `VLLM_API_KEY` từ môi trường. `EnvironmentFile=` trỏ tới một tệp, và systemd đọc nó bằng quyền root, nên mode 600 là đủ. Khoá đặt sau `--api-key` hiện ra trong `ps aux` cho mọi người, còn unit file thì tài khoản nào cũng đọc được.',
      ),
      ['ls -l /etc/vllm.env', "curl -s -o /dev/null -w '%{http_code}\\n' localhost:8000/v1/models"],
      (lab) => {
        const found = live(lab);
        const [key = ''] = found?.server.config.keys ?? [];
        return key.length >= 16 && !leaks(lab, key);
      },
    ),
    step(
      'build',
      'doors',
      L('Open port 8000 for app-1 and monitor-1 only, and keep SSH open', 'Chỉ mở cổng 8000 cho app-1 và monitor-1, và vẫn giữ SSH mở'),
      L(
        'The server listens on all addresses, so the firewall has to choose: one `ufw allow from ADDRESS to any port 8000 proto tcp` for each guest, then `ufw enable`. Ports that Docker publishes with `-p` go around ufw; a container that uses `--network host` does not.',
        'Server nghe trên mọi địa chỉ, nên tường lửa phải chọn: một lệnh `ufw allow from ĐỊA_CHỈ to any port 8000 proto tcp` cho mỗi khách, rồi `ufw enable`. Cổng mà Docker mở bằng `-p` đi vòng qua ufw; container dùng `--network host` thì không.',
      ),
      ['sudo ufw allow from 10.30.0.21 to any port 8000 proto tcp', 'sudo ufw allow from 10.30.0.31 to any port 8000 proto tcp', 'sudo ufw enable', 'sudo ufw status'],
      (lab) => {
        const server = live(lab)?.server;
        return server !== undefined && reaches(lab, lab.app.ip, server) && reaches(lab, '10.30.0.31', server) && !reaches(lab, STRANGER, server) && firewallVerdict(lab.host, STRANGER, 22) === 'pass';
      },
    ),
    step(
      'build',
      'support',
      L('From app-1, ask the adapter paperboat-support a question', 'Từ app-1, hãy hỏi adapter paperboat-support một câu'),
      L(
        'An adapter is one more model name in the same API. `ssh app-1 "COMMAND"` runs a command over there. In double quotes your shell fills in `$KEY` before it sends the line, and the quotes of the JSON need a backslash.',
        'Adapter chỉ là thêm một tên mô hình trong cùng API. `ssh app-1 "LỆNH"` chạy một lệnh ở máy kia. Trong dấu nháy kép, shell của bạn thay `$KEY` trước khi gửi dòng lệnh, và dấu nháy của JSON cần thêm dấu gạch chéo ngược.',
      ),
      ["KEY=$(sudo sed 's/.*=//' /etc/vllm.env)", `ssh app-1 "curl -s http://gpu-1:8000/v1/chat/completions -H 'Authorization: Bearer $KEY' --json '{\\"model\\": \\"paperboat-support\\", \\"messages\\": [{\\"role\\": \\"user\\", \\"content\\": \\"Hello, where is my order?\\"}]}'"`],
      (lab) => live(lab)?.server.served.some((entry) => entry.from === lab.app.ip && entry.model === 'paperboat-support' && entry.status === 200) === true,
      { once: true },
    ),
    step(
      'build',
      'watch',
      L('Let monitor-1 fetch the metrics, and read the log of the service', 'Để monitor-1 lấy metrics, và đọc log của dịch vụ'),
      L('`/metrics` needs no key. `ssh monitor-1 "curl -s http://gpu-1:8000/metrics"` proves the way is open. The log of a unit is in `journalctl -u NAME`, the one of a container in `docker logs NAME`.', '`/metrics` không cần khoá. `ssh monitor-1 "curl -s http://gpu-1:8000/metrics"` chứng minh đường đã thông. Log của unit nằm trong `journalctl -u TÊN`, của container thì ở `docker logs TÊN`.'),
      ["ssh monitor-1 \"curl -s http://gpu-1:8000/metrics\" | grep -v '^#' | head -9", 'journalctl -u vllm -n 5'],
      (lab) => knows(lab, 'got:monitor-1:8000/metrics:200') && ([...lab.world.facts].some((fact) => fact.startsWith('saw:journal:') && !/:(docker|ssh)$/.test(fact)) || knows(lab, 'saw:container-log')),
      { once: true },
    ),
    step(
      'prove',
      'crash',
      L('Kill the server with SIGKILL and show that it comes back without you', 'Giết server bằng SIGKILL và cho thấy nó tự quay lại không cần bạn'),
      L('`sudo pkill -9 vllm` is as rude as a crash. Then wait for `RestartSec` and for the model to load; `systemctl status` shows a new PID. If it stays away, look at `Restart=`.', '`sudo pkill -9 vllm` thô bạo như một sự cố thật. Sau đó chờ hết `RestartSec` và chờ mô hình nạp xong; `systemctl status` cho thấy PID mới. Nếu nó không quay lại, hãy xem `Restart=`.'),
      ['sudo pkill -9 vllm', 'sleep 60', 'systemctl status vllm', "curl -s -o /dev/null -w '%{http_code}\\n' localhost:8000/health"],
      (lab) => {
        const crash = lab.signals.filter((entry) => entry.signal === 'KILL' && /vllm/i.test(entry.command)).at(-1);
        const found = live(lab);
        return crash !== undefined && found !== null && found.server.api.started > crash.at && found.server.api.pid !== crash.pid;
      },
    ),
  ],
};
