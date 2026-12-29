import { L } from '@techverse/i18n';
import { shellBuiltins, type Command, type Manual } from '@techverse/practice-room';
import type { Launcher } from '../engine/programs';
import type { GpuLab } from '../lab';
import { curlCommand } from './curl';
import { dockerCommand } from './docker';
import { hfCommand } from './hf';
import { jq } from './jq';
import { networkCommands } from './network';
import { NUMBER_COMMANDS } from './numbers';
import { nvidiaCommands } from './nvidia';
import { ollamaCommand } from './ollama';
import { guarded } from './options';
import { processCommands } from './processes';
import { systemdCommands } from './systemd';
import { vllmCommand } from './vllm';

const MANUAL: Manual = [
  {
    title: L('The card', 'Card đồ hoạ'),
    entries: [
      ['nvidia-smi', 'nvidia-smi [-l SECONDS]', L('memory, load and processes of every GPU', 'bộ nhớ, tải và tiến trình của từng GPU')],
      ['nvidia-smi', 'nvidia-smi --query-gpu=FIELDS --format=csv', L('single values; nvidia-smi -h lists the fields', 'từng giá trị riêng; nvidia-smi -h liệt kê các trường')],
      ['nvidia-smi', 'nvidia-smi pmon | dmon | topo -m', L('load by process, load by card, how cards are connected', 'tải theo tiến trình, tải theo card, cách các card nối với nhau')],
      ['nvidia-ctk', 'nvidia-ctk runtime configure --runtime=docker', L('tells Docker about the NVIDIA runtime', 'khai báo runtime NVIDIA với Docker')],
    ],
  },
  {
    title: L('Models and servers', 'Mô hình và server'),
    entries: [
      ['hf', 'hf download ORG/NAME, hf cache ls', L('fetches a model; hf alone lists the models of this lab', 'tải mô hình; gõ hf để xem các mô hình của lab này')],
      ['vllm', 'vllm serve MODEL [options] [&]', L('starts a server; vllm serve --help lists the options', 'chạy server; vllm serve --help liệt kê các tuỳ chọn')],
      ['vllm', 'vllm bench serve [options]', L('sends a load and measures the answers', 'gửi tải và đo câu trả lời')],
      ['ollama', 'ollama list | ps | run | show | stop | serve', L('the other kind of server', 'loại server thứ hai')],
      ['curl', 'curl -s URL [-H HEADER] [--json DATA] [-N]', L('sends an HTTP request', 'gửi một request HTTP')],
      ['jq', "jq '.choices[0].message.content'", L('picks values out of JSON', 'lấy giá trị ra khỏi JSON')],
    ],
  },
  {
    title: L('The machine', 'Máy chủ'),
    entries: [
      ['ps', 'ps aux | ps -o pid,user,etime,args -p PID', L('processes', 'tiến trình')],
      ['kill', 'kill [-9] PID, pkill -f PATTERN, jobs', L('ends a process', 'kết thúc tiến trình')],
      ['free', 'free -h, df -h, du -sh DIR, nproc', L('memory, disk and cores', 'bộ nhớ, ổ đĩa và số nhân')],
      ['ss', 'ss -tlnp', L('who listens on which port', 'tiến trình nào nghe trên cổng nào')],
      ['systemctl', 'sudo systemctl start | restart | enable | status UNIT', L('services', 'dịch vụ')],
      ['journalctl', 'journalctl -u UNIT [-n 50] [--since "10 min ago"]', L('logs of services', 'log của dịch vụ')],
      ['docker', 'docker run | ps | logs | stop', L('containers', 'container')],
      ['ufw', 'sudo ufw status | allow from IP to any port N', L('firewall', 'tường lửa')],
      ['ssh', 'ssh app-1 [COMMAND]', L('goes to another machine of the lab', 'sang một máy khác của lab')],
    ],
  },
  {
    title: L('Files and sums', 'Tệp và phép tính'),
    entries: [
      ['cat', 'cat, less, head, tail, grep, nano, ls, cp, rm', L('files, as in any shell', 'làm việc với tệp như trong mọi shell')],
      ['sed', "sed -i 's/OLD/NEW/' FILE", L('changes a file in place', 'sửa tệp tại chỗ')],
      ['python3', 'python3 -c "print(8e9 * 2 / 1024**3)"', L('does sums', 'làm phép tính')],
      ['watch', 'watch -n 2 COMMAND', L('repeats a command', 'lặp lại một lệnh')],
      ['sleep', 'sleep 30', L('lets time pass', 'chờ thời gian trôi qua')],
    ],
  },
];

export const BUILTINS = shellBuiltins(MANUAL, L('The machine is simulated in your browser. Models have invented names and realistic sizes.', 'Máy chủ được mô phỏng trong trình duyệt của bạn. Các mô hình có tên bịa ra và kích thước như thật.'));

export function gpuCommands(lab: GpuLab, launchers: Readonly<Record<string, Launcher>>): Record<string, Command> {
  return guarded({
    ...NUMBER_COMMANDS,
    ...nvidiaCommands(lab),
    ...processCommands(lab),
    ...systemdCommands(lab),
    ...networkCommands(lab),
    curl: curlCommand(lab),
    docker: dockerCommand(lab),
    hf: hfCommand(lab),
    jq,
    ollama: ollamaCommand(lab, launchers),
    vllm: vllmCommand(lab, launchers),
  });
}
