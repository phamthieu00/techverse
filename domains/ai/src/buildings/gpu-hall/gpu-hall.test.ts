import { describe, expect, it } from 'vitest';
import { random } from '../../bench/random';
import { auditBuilding } from '../../testing';
import { firstModel, fitTheModel, fastButWrong, outOfMemory, productionServer, slowAndIdle } from './jobs';
import { labOf, openLab, type GpuLab } from './lab';
import { building } from './meta';
import { GpuRun, type GpuJob } from './room/job';
import { cardsOf, modelServersOf } from './room/picture';
import { solve, transcript, typeIn } from './room/solve';

const JOBS: GpuJob[] = [firstModel, fitTheModel, productionServer, outOfMemory, slowAndIdle, fastButWrong];
/** Promises that hold before the repair and must still hold after it. */
const KEPT: Record<string, string[]> = { 'out-of-memory-at-noon': ['chats', 'search'] };

/** Types lines and returns what they printed. */
function type(run: GpuRun, ...lines: string[]): string {
  const from = run.session.lines.at(-1)?.id ?? 0;
  for (const text of lines) run.send({ kind: 'line', text });
  return transcript(run.session, from);
}

/** The worked solution up to a step, which is left open. */
function upTo(job: GpuJob, id: string): GpuRun {
  const run = new GpuRun(job);
  for (let guard = 0; run.current && run.current.id !== id && guard < 40; guard++) type(run, ...run.current.commands);
  expect(run.current?.id).toBe(id);
  return run;
}

it('keeps the promises of a building', async () => {
  expect(await auditBuilding(building)).toEqual([]);
});

describe.each(JOBS.map((job) => [job.id, job] as const))('%s', (_, job) => {
  it('is solved by its own commands, without a mistake', () => {
    const { run, text } = solve(job);
    expect(job.objectives.filter((objective) => !run.isDone(objective.id)).map((objective) => objective.id)).toEqual([]);
    expect([run.finished, run.mistakes]).toEqual([true, 0]);
    expect(text).not.toMatch(/undefined|NaN|\[object/);
  });

  it('has nothing done at the start', () => {
    const run = new GpuRun(job);
    type(run, 'help', 'ls', 'pwd');
    expect(job.objectives.filter((objective) => run.isDone(objective.id))).toEqual([]);
    expect(job.objectives.filter((objective) => objective.done(run.session, 0)).map((objective) => objective.id)).toEqual(KEPT[job.id] ?? []);
  });

  it('happens the same way every time', () => {
    expect(solve(job).text).toBe(solve(job).text);
  });

  it('draws every byte that is in use, and no more than the card has', () => {
    const run = new GpuRun(job);
    for (const line of job.objectives.flatMap((objective) => objective.commands)) {
      type(run, line);
      for (const card of cardsOf(labOf(run.session))) {
        expect(card.used, line).toBeLessThanOrEqual(card.total);
        expect(Math.abs(card.parts.reduce((sum, part) => sum + part.bytes, 0) - card.used), line).toBeLessThan(1024);
        expect(card.parts.every((part) => part.bytes >= -1), line).toBe(true);
      }
    }
  });
});

describe('ideas that do not solve the first model', () => {
  const REPO = 'sampan/Sampan-1.7B-Instruct';

  it('a request with a wrong name, or as a web form', () => {
    const run = upTo(firstModel, 'chat');
    expect(type(run, `curl -s localhost:8000/v1/chat/completions --json '{"model": "sampan", "messages": [{"role": "user", "content": "Hi"}]}'`)).toContain('does not exist');
    expect(type(run, `curl -s localhost:8000/v1/chat/completions -d '{"model": "${REPO}", "messages": [{"role": "user", "content": "Hi"}]}'`)).toContain('"code":415');
    expect(run.isDone('chat')).toBe(false);
  });

  it('kill -9, which is no clean stop', () => {
    const run = upTo(firstModel, 'clean-stop');
    type(run, 'kill -9 %1', 'sleep 3');
    expect(labOf(run.session).machine.used(0)).toBe(0);
    expect(run.isDone('clean-stop')).toBe(false);
  });

  it('a smaller share that is open to the network, and a closed server that takes everything', () => {
    for (const flags of ['--gpu-memory-utilization 0.45', '--host 127.0.0.1']) {
      const run = upTo(firstModel, 'smaller');
      type(run, `vllm serve ${REPO} ${flags} > serve.log 2>&1 &`, 'sleep 30');
      expect(labOf(run.session).machine.used(0), flags).toBeGreaterThan(0);
      expect(run.finished, flags).toBe(false);
    }
  });
});

describe('ideas that do not make the model fit', () => {
  it('sizes in GB instead of GiB, or the cache of a single conversation', () => {
    const run = upTo(fitTheModel, 'estimate');
    type(run, "printf 'weights = 15.99\\ncache = 8.79\\n' > estimate.txt");
    expect(run.isDone('estimate')).toBe(false);
    type(run, "printf 'weights = 14.89\\ncache = 0.55\\n' > estimate.txt");
    expect(run.isDone('estimate')).toBe(false);
    type(run, "printf 'weights = 14.9\\ncache = 8.8\\n' > estimate.txt");
    expect(run.isDone('estimate')).toBe(true);
  });

  it('a shorter context with 16-bit weights: it starts, and the load test shows preemptions', () => {
    const run = upTo(fitTheModel, 'chat-server');
    type(run, 'vllm serve /srv/models/Sampan-8B-Instruct --max-model-len 8192 > chat.log 2>&1 &', 'sleep 40');
    expect(type(run, "grep 'KV cache size' chat.log")).toContain('40,882');
    expect(type(run, 'vllm bench serve --max-concurrency 16 --num-prompts 48 --random-input-len 3600 --random-output-len 400')).toContain('Successful requests');
    expect(type(run, "curl -s localhost:8000/metrics | grep '^vllm:num_preemptions'")).not.toMatch(/ 0(\.0)?$/m);
    expect([run.isDone('chat-server'), run.isDone('chat-proof')]).toEqual([false, false]);
  });

  it('the smallest file, whose answers are not good enough, and a second card for a small model', () => {
    for (const command of ['vllm serve /srv/models/Sampan-8B-Instruct-AWQ --max-model-len 8192', 'vllm serve /srv/models/Sampan-8B-Instruct-FP8 --max-model-len 8192 --tensor-parallel-size 2']) {
      const run = upTo(fitTheModel, 'chat-server');
      type(run, `${command} > chat.log 2>&1 &`, 'sleep 45');
      expect(modelServersOf(labOf(run.session)).map((server) => server.state), command).toEqual(['ready']);
      expect(run.isDone('chat-server'), command).toBe(false);
    }
  });

  it('the big model with default settings, with four bits, or beside the first server', () => {
    const start = (model: string, more = '') => `vllm serve /srv/models/${model} --port 8001 --tensor-parallel-size 2 --max-model-len 8192 ${more} > analysts.log 2>&1 &`;
    for (const lines of [['pkill vllm', 'sleep 3', start('Sampan-30B-Instruct-FP8')], ['pkill vllm', 'sleep 3', start('Sampan-30B-Instruct-AWQ', '--max-num-seqs 8')], [start('Sampan-30B-Instruct-FP8', '--max-num-seqs 8')]]) {
      const run = upTo(fitTheModel, 'analyst-server');
      type(run, ...lines, 'sleep 60');
      expect(run.isDone('analyst-server'), lines.join('; ')).toBe(false);
    }
  });
});

describe('ideas that do not make a server for production', () => {
  const service = (job: GpuJob) => job.objectives.find((objective) => objective.id === 'service')?.commands ?? [];
  const withUnit = (change: (line: string) => string | null) => {
    const run = upTo(productionServer, 'service');
    type(run, ...service(productionServer).map(change).filter((line) => line !== null));
    return run;
  };

  it('root as the user, no restart, or a start that nobody repeats', () => {
    for (const change of [(line: string) => line.replace('User=vllm', 'User=root'), (line: string) => line.replace('Restart=on-failure', 'Restart=no'), (line: string) => line.replace('enable --now', 'start')]) {
      const run = withUnit(change);
      expect(modelServersOf(labOf(run.session)).map((server) => server.state)).toEqual(['ready']);
      expect(run.isDone('service')).toBe(false);
    }
  });

  it('a key in a file for everybody, or on the command line', () => {
    const open = withUnit((line) => (line.startsWith('sudo chmod 600') ? null : line));
    expect([open.isDone('service'), open.isDone('key')]).toEqual([true, false]);
    type(open, 'sudo chmod 600 /etc/vllm.env');
    expect(open.isDone('key')).toBe(true);
    const visible = withUnit((line) => (line.startsWith('EnvironmentFile') ? null : line.replace('--port 8000', '--port 8000 --api-key 0123456789abcdef0123')));
    expect(type(visible, 'ps aux | grep api-key')).toContain('0123456789abcdef0123');
    expect([visible.isDone('service'), visible.isDone('key')]).toEqual([true, false]);
  });

  it('a port that is open to the whole network', () => {
    const run = upTo(productionServer, 'doors');
    type(run, 'sudo ufw allow 8000/tcp', 'sudo ufw enable');
    expect(run.isDone('doors')).toBe(false);
  });

  it('a port that Docker publishes around the firewall; with the network of the host it holds', () => {
    const start = (network: string) => `sudo docker run -d --name chat --gpus all --restart unless-stopped ${network} -v /srv:/srv:ro --env-file /etc/vllm.env vllm/vllm-openai:latest /srv/models/Sampan-8B-Instruct-FP8 --served-model-name paperboat-chat --max-model-len 16384 --enable-lora --max-lora-rank 32 --lora-modules paperboat-support=/srv/adapters/paperboat-support`;
    const doors = productionServer.objectives.find((objective) => objective.id === 'doors')?.commands ?? [];
    for (const [network, good] of [['-p 8000:8000', false], ['--network host', true]] as const) {
      const run = upTo(productionServer, 'service');
      type(run, 'echo "VLLM_API_KEY=$(openssl rand -hex 24)" | sudo tee /etc/vllm.env > /dev/null', 'sudo chmod 600 /etc/vllm.env', start(network), 'sleep 60', ...doors);
      expect([run.isDone('service'), run.isDone('key'), run.isDone('doors')], network).toEqual([true, true, good]);
    }
  });

  it('a change that breaks an earlier step takes its tick away', () => {
    const run = upTo(productionServer, 'support');
    type(run, 'sudo chmod 644 /etc/vllm.env');
    expect(run.isDone('key')).toBe(false);
  });
});

describe('ideas that do not survive noon', () => {
  const CONF = '/etc/reranker.conf';
  const UNIT = '/etc/systemd/system/chat.service';
  const again = ['sudo systemctl daemon-reload', 'sudo systemctl restart reranker', 'sudo systemctl restart chat', 'sleep 40'];
  const batch = (size: number) => `sudo sed -i 's/^MAX_BATCH=64/MAX_BATCH=${size}/' ${CONF}`;
  const share = (value: number) => `sudo sed -i 's/utilization 0.86/utilization ${value}/' ${UNIT}`;
  const after = (...lines: string[]) => {
    const run = upTo(outOfMemory, 'room');
    type(run, ...lines);
    return run;
  };
  const done = (run: GpuRun) => ['room', 'chats', 'search'].map((id) => run.isDone(id));

  it('blames the wrong one', () => {
    const run = upTo(outOfMemory, 'cause');
    type(run, 'diagnose 1', 'diagnose 2', 'diagnose 9');
    expect([run.mistakes, run.isDone('cause')]).toEqual([2, false]);
  });

  it('only a restart, or only one of the two limits', () => {
    for (const lines of [again, [batch(32), ...again], [share(0.78), ...again]]) {
      const run = after(...lines);
      expect(done(run)[0], lines[0]).toBe(false);
      expect(type(run, 'replay-noon'), lines[0]).toContain('Noon would break again.');
      expect(run.finished).toBe(false);
    }
  });

  it('batches so small that the search is late, or a share so small that chats wait', () => {
    expect(done(after(batch(16), ...again))).toEqual([true, true, false]);
    expect(done(after(batch(32), share(0.6), ...again))).toEqual([true, false, true]);
  });

  it('a smaller model that answers worse', () => {
    expect(done(after(batch(32), share(0.78), `sudo sed -i 's/Instruct-FP8/Instruct-AWQ/' ${UNIT}`, ...again))).toEqual([true, false, true]);
  });

  it('a change in the files that nobody has loaded', () => {
    expect(done(after(batch(32), share(0.78)))[0]).toBe(false);
  });
});

describe('ideas that leave the GPU idle', () => {
  const OVERRIDE = '/etc/systemd/system/ollama.service.d/override.conf';
  const again = ['sudo systemctl daemon-reload', 'sudo systemctl restart ollama', 'sleep 15'];
  const context = (tokens: number) => `sudo sed -i 's/CONTEXT_LENGTH=65536/CONTEXT_LENGTH=${tokens}/' ${OVERRIDE}`;
  const kernel = 'sudo pkill -f ipykernel_launcher';

  it('starts with most layers on the CPU and a slow answer', () => {
    const run = upTo(slowAndIdle, 'cause');
    expect(type(run, 'ollama ps')).toMatch(/\d+%\/\d+% CPU\/GPU/);
    const rate = Number(/eval rate: +([\d.]+)/.exec(type(run, 'ollama run sampan:8b-instruct-q8_0 --verbose "Hello"').split('prompt eval rate')[1])?.[1]);
    expect(rate).toBeGreaterThan(1);
    expect(rate).toBeLessThan(10);
  });

  it('only one half of the repair, or less than what was promised', () => {
    for (const lines of [[kernel, ...again], [context(16_384), ...again], [kernel, context(8192), ...again], [kernel, context(16_384), `sudo sed -i 's/PARALLEL=2/PARALLEL=1/' ${OVERRIDE}`, ...again], [kernel, context(16_384), 'sleep 15']]) {
      const run = upTo(slowAndIdle, 'room');
      type(run, ...lines, 'ollama run sampan:8b-instruct-q8_0 "Hello"');
      expect(run.isDone('fits'), lines.join('; ')).toBe(false);
    }
  });

  it('the end of somebody else\'s training run', () => {
    const run = upTo(slowAndIdle, 'room');
    type(run, 'sudo pkill -f train.py');
    expect(run.mistakes).toBe(1);
  });
});

describe('ideas that leave the answers wrong', () => {
  const UNIT = '/etc/systemd/system/chat.service';
  const again = ['sudo systemctl daemon-reload', 'sudo systemctl restart chat', 'sleep 45'];
  const drop = (flag: string) => `sudo sed -i '/--${flag}/d' ${UNIT}`;

  it('blames the weights, the format, the load or the card', () => {
    const run = upTo(fastButWrong, 'cause');
    type(run, 'diagnose', 'diagnose 1', 'diagnose 2', 'diagnose 3', 'diagnose 4');
    expect([run.mistakes, run.isDone('cause')]).toEqual([4, false]);
  });

  it('a single repair: the next symptom takes its place', () => {
    const run = upTo(fastButWrong, 'words');
    type(run, drop('tokenizer'), ...again);
    expect([run.isDone('words'), run.isDone('end')]).toEqual([true, false]);
    expect(type(run, 'run-evals')).toMatch(/total +\d+ of 40/);
    expect(run.finished).toBe(false);
  });

  it('no limit at all, which does not start, or one that is too short', () => {
    const run = upTo(fastButWrong, 'long');
    // The last line of the command ends in a backslash once the option after it is gone.
    type(run, `sudo sed -i 's/--max-model-len 4096//' ${UNIT}`, ...again);
    expect(type(run, 'journalctl -u chat -n 40')).toContain('131072');
    expect(modelServersOf(labOf(run.session)).some((server) => server.state === 'ready')).toBe(false);
    expect(run.isDone('long')).toBe(false);
    const short = upTo(fastButWrong, 'long');
    type(short, `sudo sed -i 's/4096/8192/' ${UNIT}`, ...again, 'run-evals');
    expect([short.isDone('long'), short.finished]).toEqual([false, false]);
  });

  it('a new name, which the web application does not know', () => {
    const run = upTo(fastButWrong, 'words');
    type(run, drop('tokenizer'), `sudo sed -i 's/paperboat-chat/sampan/' ${UNIT}`, ...again);
    expect(run.isDone('words')).toBe(false);
  });
});

/** Values that were never filled in, and errors of JavaScript, which the shell prints as if a program had written them. */
const HOLE = /\bundefined\b|\bNaN\b|\[object|Cannot (read|set|convert|access|destructure)|is not (a function|iterable|a constructor)|Invalid (regular expression|array length|count value|string length|time value)|Maximum call stack|must be between/;

describe('the shell', () => {
  const lab = (): GpuLab => openLab({ cards: 2, models: [{ dir: '/srv/models/M', repo: 'sampan/Sampan-1.7B-Instruct', owner: 'root' }] });

  it('is honest about what it does not know', () => {
    const one = lab();
    for (const [line, words] of [
      ['banana', 'banana: command not found'],
      ['nvidia-smi --banana', 'Option "--banana" is not recognized'],
      ['nvidia-smi --query-gpu=banana --format=csv', 'Field "banana" is not a valid field to query'],
      ['nvidia-smi pmon --banana', 'not recognized'],
      ['vllm banana', "invalid choice: 'banana'"],
      ['vllm serve /srv/models/M --banana 1', 'unrecognized arguments: --banana'],
      ['vllm serve /srv/models/none', 'none'],
      ['vllm bench serve --banana', 'unrecognized arguments: --banana'],
      ['ollama banana', 'unknown command "banana" for "ollama"'],
      ['ollama serve --banana', 'unknown flag: --banana'],
      ['hf banana', "No such command 'banana'"],
      ['hf download sampan/Sampan-1.7B-Instruct --banana', 'No such option: --banana'],
      ['docker banana', 'unknown command: docker banana'],
      ['docker run --banana x', 'unknown flag: --banana'],
      ['docker ps --banana', 'unknown flag: --banana'],
      ['docker run nobody/nothing', 'pull access denied'],
      ['systemctl banana', "Unknown command verb 'banana'"],
      ['systemctl status banana', 'Unit banana.service could not be found'],
      ['systemctl --banana', "unrecognized option '--banana'"],
      ['journalctl --banana', "unrecognized option '--banana'"],
      ['journalctl -Z', "invalid option -- 'Z'"],
      ['curl --banana localhost', 'option --banana: is unknown'],
      ['curl http://banana/', 'Could not resolve host: banana'],
      ['curl localhost:8000/health', 'Failed to connect'],
      ['ps --banana', 'unknown gnu long option'],
      ['free --banana', "unrecognized option '--banana'"],
      ['df -Z', "invalid option -- 'Z'"],
      ['du --banana', "unrecognized option '--banana'"],
      ['pkill --banana x', "unrecognized option '--banana'"],
      ['kill 99999', 'No such process'],
      ["echo '{}' | jq --banana .", 'Unknown option: --banana'],
      ["echo '{}' | jq '.['", 'syntax error'],
      ['python3 train.py', 'no real Python'],
      ['lsof -i', 'not in this lab'],
      ['ssh nowhere', 'Could not resolve hostname'],
    ]) expect(typeIn(one, line), line).toContain(words);
  });

  it('measures sizes as du does', () => {
    const one = lab();
    typeIn(one, 'mkdir -p a/b', 'echo hello > a/b/c');
    expect(typeIn(one, 'du a').split('\n').map((line) => line.split('\t')[1]).filter(Boolean)).toEqual(['a/b', 'a']);
    expect(typeIn(one, 'du -sh /srv/models/M')).toMatch(/^3\.\dG\t\/srv\/models\/M/);
  });

  it('survives some hundred odd lines on every machine, and never prints a hole', () => {
    const PROGRAMS = ['nvidia-smi', 'nvidia-smi pmon', 'nvidia-smi dmon', 'nvidia-smi topo', 'nvidia-ctk runtime configure', 'vllm', 'vllm serve', 'vllm bench serve', 'ollama', 'ollama run', 'ollama show', 'ollama stop', 'hf', 'hf download', 'hf cache', 'docker', 'docker run', 'docker run --gpus all', 'docker logs', 'docker rm', 'docker ps', 'systemctl', 'sudo systemctl', 'sudo systemctl restart', 'systemctl status', 'journalctl', 'journalctl -u', 'curl', 'curl -s', 'curl --json', 'jq', 'echo 1 | jq', 'ps', 'ps -o', 'kill', 'sudo pkill', 'pgrep', 'free', 'df', 'du', 'ss', 'ufw', 'sudo ufw', 'ssh', 'ssh app-1', 'ping', 'watch', 'python3 -c', 'echo 2 | bc', 'export', 'unset', 'nohup', 'sudo', 'cat', 'sed -i', 'grep', 'run-evals', 'diagnose', 'replay-noon'];
    const WORDS = ['', '-', '--', '---', '-x', '-1', '0', '1', '99999999999', '1e400', '-n', '-p', '-u', '-l', '-a', '-f', '--format=csv', '--query-gpu=', '--query-gpu=name', '--port', '--port 0', '--port=99999', '--max-model-len 1', '--tensor-parallel-size 7', '--gpus', '--gpus 5', '-v :', '-p ::', '-e', '/', '.', '..', '~', '/srv/models/M', '/etc', 'chat', 'ollama', 'docker', 'ubuntu', 'vllm/vllm-openai', 'localhost', 'localhost:8000/v1/models', 'http://', 'http://gpu-1:8010/metrics', '%1', '%%', '$', '$HOME', '"', "'", '""', "'{'", "'.a | .b'", "'.[0]?'", '|', '| cat', '&', '&&', ';', '>', '> x', '< x', '<<EOF', '*', '[', '\\', '(', ')', 'ü', '模型', "'print(1)'", "'print('", 'start', 'enable', 'from any', 'allow', 'delete 1', 'configure', 'rm', 'ls', 'EOF'];
    for (const [index, job] of JOBS.entries()) {
      const draw = random(700 + index);
      const pick = (list: readonly string[]) => list[Math.floor(draw.next() * list.length)];
      const run = new GpuRun(job);
      for (let count = 0; count < 200; count++) {
        const line = [pick(PROGRAMS), ...Array.from({ length: Math.floor(draw.next() * 4) }, () => pick(WORDS))].join(' ');
        let out = '';
        expect(() => (out = type(run, line)), `${job.id}: ${line}`).not.toThrow();
        expect(out, `${job.id}: ${line}`).not.toMatch(HOLE);
        // Leaves an open here-document, an editor, another machine or a chat, so that the next line is a command again.
        run.send({ kind: 'cancel' });
        for (let guard = 0; run.session.frames.length > 1 && guard < 5; guard++) type(run, 'exit', '/bye');
        expect(run.session.frames, line).toHaveLength(1);
      }
      expect(run.finished).toBe(false);
      expect(type(run, 'echo still here')).toContain('still here');
    }
  });
});
