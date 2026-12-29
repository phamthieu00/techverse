import { L } from '@techverse/i18n';
import { clock, WRONG } from '@techverse/practice-room';
import { GIB } from './hardware';
import type { Daemon, Machine, Process } from './machine';
import { ollamaOf } from './ollama';
import type { Launcher } from './programs';

/** Other people who use the same machine: a notebook, a training run, and the help desk that asks questions. */

const HOUR = 3_600_000;
export const NOTEBOOK_GIB = 12.6;
const TRAINING_GIB = 19.5;

/** `2026-12-25 16:12:40.107`, as Jupyter writes it. */
const written = (at: number): string => `${clock.minute(at).slice(0, 10)} ${clock.time(at)}.${String(at % 1000).padStart(3, '0')}`;

/**
 * JupyterLab with one kernel. The kernel was used on a Friday and kept its
 * variables on the card. If it is ended by a signal, Jupyter starts an empty one.
 */
export const notebookLauncher =
  (startedAt: number): Launcher =>
  (machine, _argv, launch) => {
    const id = '4f0c21be-6d1a-4a3c-9b7e-0c5d1e8a7f42';
    const sink = launch.sink(() => server.pid);
    const say = (at: number, text: string) => sink(at, `[I ${written(at)} ServerApp] ${text}`);
    let kernel: Process;
    const open = (gibOnCard: number): void => {
      kernel = machine.spawn({
        user: launch.user,
        ppid: server.pid,
        command: `/srv/notebooks/venv/bin/python3 -m ipykernel_launcher -f /srv/notebooks/runtime/kernel-${id}.json`,
        ramMiB: gibOnCard > 0 ? 5120 : 78,
        cpu: 0,
        vram: new Map(gibOnCard > 0 ? [[0, gibOnCard * GIB]] : []),
        signal: (signal) => {
          // An interrupt stops the cell that runs, and none does.
          if (signal === 'INT') return;
          machine.exit(kernel.pid);
          sink(machine.now, `[W ${written(machine.now)} ServerApp] AsyncIOLoopKernelRestarter: restarting kernel (1/5), keep ports`);
          open(0);
        },
      });
    };
    const server = machine.spawn({ user: launch.user, command: launch.command, ramMiB: 143, cpu: 0.1, signal: () => {
      machine.exit(kernel.pid);
      machine.exit(server.pid);
      launch.onExit(0);
    } });
    if (machine.now > startedAt + 2 * HOUR) {
      open(0);
      return { pid: server.pid, signal: server.signal };
    }
    open(NOTEBOOK_GIB);
    say(startedAt + 4_107, `Kernel started: ${id}`);
    say(startedAt + 1.6 * HOUR + 11_532, 'Saving file at /embedding-test.ipynb');
    say(startedAt + 1.61 * HOUR + 3_020, `Starting buffering for ${id}:9d0b7a55-1f0e-4f3b-8a42-77ad0c6f2b19`);
    return { pid: server.pid, signal: server.signal };
  };

/** A training run on the second card that has been booked for it. Its owner starts it again if somebody ends it. */
export class Training implements Daemon {
  private readonly machine: Machine;
  private readonly startedAt: number;
  process: Process | null = null;
  private againAt = Infinity;

  constructor(machine: Machine) {
    this.machine = machine;
    this.startedAt = machine.now;
    machine.daemons.add(this);
    this.open();
  }

  private open(): void {
    const { machine } = this;
    const process = machine.spawn({
      user: 'lan',
      command: '/home/lan/venv/bin/python3 train.py --config part-numbers-lora.yaml --resume latest',
      ramMiB: 9_310,
      cpu: 112,
      tty: 'pts/3',
      vram: new Map([[1, TRAINING_GIB * GIB]]),
      load: new Map([[1, 0.97]]),
      signal: () => {
        machine.exit(process.pid);
        this.process = null;
        this.againAt = machine.now + 20_000;
        machine.world.facts.add(`${WRONG}training`);
        const minutes = Math.floor(((machine.now - this.startedAt) / 60_000) % 60);
        machine.remarks.push(
          L(
            `That was the training run of Lan. Its last checkpoint is ${minutes} minutes old, and that work is lost. Lan starts it again. It was on GPU 1 and had nothing to do with your model.`,
            `Đó là lần huấn luyện của Lan. Checkpoint gần nhất đã cũ ${minutes} phút, và phần việc từ đó tới giờ mất trắng. Lan khởi động lại nó. Nó chạy trên GPU 1 và không liên quan gì tới mô hình của bạn.`,
          ),
        );
      },
    });
    this.process = process;
  }

  tick(now: number): void {
    if (now < this.againAt) return;
    this.againAt = Infinity;
    this.open();
  }
}

/** One person at the help desk: a question, the answer, some seconds to read it, the next question. */
export class HelpDesk implements Daemon {
  private readonly machine: Machine;
  private readonly tag: string;
  private busy = false;
  private nextAt = 0;

  constructor(machine: Machine, tag: string) {
    this.machine = machine;
    this.tag = tag;
    machine.daemons.add(this);
  }

  tick(now: number): void {
    const server = ollamaOf(this.machine);
    const tag = server?.find(this.tag);
    if (!server || !tag || this.busy || now < this.nextAt) return;
    this.busy = true;
    server.submit(tag, { prompt: 1_100, output: 180 }, () => {
      this.busy = false;
      this.nextAt = this.machine.now + 8_000;
    });
  }
}
