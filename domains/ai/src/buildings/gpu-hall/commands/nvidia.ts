import { clock, failure, flags, joined, readFile, type Command, type Ctx } from '@techverse/practice-room';
import { mib } from '../engine/hardware';
import { DAEMON_FILE } from '../engine/docker';
import type { Machine, Process } from '../engine/machine';
import type { GpuLab } from '../lab';

/** `nvidia-smi` and the tool that makes containers see a card. */

export const DRIVER = '595.71.05';
const CUDA = '13.2';
const RESERVED_MIB = 4;

const percent = (share: number): number => Math.round(share * 100);
const usedMiB = (machine: Machine, card: number): number => mib(machine.used(card)) + RESERVED_MIB;
/** Share of the time in which the memory of the card is read or written. */
const memoryLoad = (machine: Machine, card: number): number => percent(machine.load(card) * 0.7);
const stateOf = (machine: Machine, card: number): string => (machine.load(card) > 0 ? 'P0' : machine.used(card) > 0 ? 'P0' : 'P8');
const uuidOf = (card: number): string => `GPU-${['5b1f07d2-3c64-9a0e-81c7-2f6d40be93a1', 'c8e2946f-70ab-1d35-b6f4-90a7e315dc28'][card] ?? '00000000-0000-0000-0000-000000000000'}`;
const busOf = (card: number): string => `00000000:${['17', 'CA'][card] ?? '00'}:00.0`;

const usersOf = (machine: Machine, card: number): Process[] => [...machine.processes.values()].filter((entry) => (entry.vram.get(card) ?? 0) > 0).sort((a, b) => a.pid - b.pid);

const cell = (left: string, right: string, width: number): string => left + right.padStart(width - left.length);

function table(machine: Machine, cards: readonly number[], inside: boolean): string {
  const edge = `+${'-'.repeat(89)}+`;
  const rule = `+${'-'.repeat(41)}+${'-'.repeat(24)}+${'-'.repeat(22)}+`;
  const row = (a: string, b: string, c: string) => `|${a}|${b}|${c}|`;
  const lines = [
    clock.date(machine.now).replace(' +07', ''),
    edge,
    `|${cell(cell(cell(` NVIDIA-SMI ${DRIVER}`, `Driver Version: ${DRIVER}`, 60), `CUDA Version: ${CUDA}`, 84), '', 89)}|`,
    rule,
    row(cell(' GPU  Name', 'Persistence-M ', 41), cell(' Bus-Id', 'Disp.A ', 24), ' Volatile Uncorr. ECC '),
    row(cell(' Fan  Temp   Perf', 'Pwr:Usage/Cap ', 41), '           Memory-Usage ', ' GPU-Util  Compute M. '),
    row(' '.repeat(41), ' '.repeat(24), '               MIG M. '),
    `|${'='.repeat(41)}+${'='.repeat(24)}+${'='.repeat(22)}|`,
  ];
  for (const card of cards) {
    const spec = machine.cards[card];
    lines.push(
      row(cell(`${String(card).padStart(4)}  ${spec.name}`, 'On  ', 41), cell(`   ${busOf(card)}`, 'Off ', 24), cell('', '0 ', 22)),
      row(cell(`  0%   ${machine.celsius(card)}C    ${stateOf(machine, card)}`, `${machine.watts(card)}W / ${String(spec.capWatts).padStart(4)}W `, 41), `${`${usedMiB(machine, card)}MiB`.padStart(11)} /${`${spec.memoryMiB}MiB`.padStart(10)} `, cell(`${`${percent(machine.load(card))}%`.padStart(8)}`, 'Default ', 22)),
      row(' '.repeat(41), ' '.repeat(24), cell('', 'N/A ', 22)),
      rule,
    );
  }
  lines.push('', edge, `|${' Processes:'.padEnd(89)}|`, `|${'  GPU   GI   CI              PID   Type   Process name'.padEnd(77)}${'GPU Memory '.padStart(12)}|`, `|${'        ID   ID'.padEnd(77)}${'Usage      '.padStart(12)}|`, `|${'='.repeat(89)}|`);
  // A container sees only its own processes, and the ones of the machine are none of them.
  const rows = inside ? [] : cards.flatMap((card) => usersOf(machine, card).map((entry) => `|${`${String(card).padStart(5)}   N/A  N/A ${String(entry.pid).padStart(15)}      C   ${entry.title.length > 36 ? `...${entry.title.slice(-33)}` : entry.title}`.padEnd(77)}${`${mib(entry.vram.get(card) ?? 0)}MiB `.padStart(12)}|`));
  lines.push(...(rows.length > 0 ? rows : [`|${'  No running processes found'.padEnd(89)}|`]), edge);
  return joined(lines);
}

type Field = { unit?: string; read(machine: Machine, card: number): string | number };
const FIELDS: Record<string, Field> = {
  index: { read: (_, card) => card },
  name: { read: (machine, card) => machine.cards[card].name },
  gpu_name: { read: (machine, card) => machine.cards[card].name },
  uuid: { read: (_, card) => uuidOf(card) },
  gpu_uuid: { read: (_, card) => uuidOf(card) },
  'pci.bus_id': { read: (_, card) => busOf(card) },
  driver_version: { read: () => DRIVER },
  count: { read: (machine) => machine.cards.length },
  timestamp: { read: (machine) => `${clock.minute(machine.now).slice(0, 10).replaceAll('-', '/')} ${clock.time(machine.now)}.000` },
  pstate: { read: stateOf },
  persistence_mode: { read: () => 'Enabled' },
  'memory.total': { unit: 'MiB', read: (machine, card) => machine.cards[card].memoryMiB },
  'memory.used': { unit: 'MiB', read: usedMiB },
  'memory.free': { unit: 'MiB', read: (machine, card) => machine.cards[card].memoryMiB - usedMiB(machine, card) },
  'utilization.gpu': { unit: '%', read: (machine, card) => percent(machine.load(card)) },
  'utilization.memory': { unit: '%', read: memoryLoad },
  'temperature.gpu': { read: (machine, card) => machine.celsius(card) },
  'power.draw': { unit: 'W', read: (machine, card) => machine.watts(card).toFixed(2) },
  'power.limit': { unit: 'W', read: (machine, card) => machine.cards[card].capWatts.toFixed(2) },
};

interface App {
  card: number;
  process: Process;
}
const APP_FIELDS: Record<string, { unit?: string; read(app: App, machine: Machine): string | number }> = {
  pid: { read: ({ process }) => process.pid },
  process_name: { read: ({ process }) => process.title },
  name: { read: ({ process }) => process.title },
  used_memory: { unit: 'MiB', read: ({ card, process }) => mib(process.vram.get(card) ?? 0) },
  used_gpu_memory: { unit: 'MiB', read: ({ card, process }) => mib(process.vram.get(card) ?? 0) },
  gpu_uuid: { read: ({ card }) => uuidOf(card) },
  gpu_name: { read: ({ card }, machine) => machine.cards[card].name },
  gpu_bus_id: { read: ({ card }) => busOf(card) },
};

function csv<T>(names: string, format: string, fields: Record<string, { unit?: string; read(item: T): string | number }>, items: readonly T[]): { out?: string; err?: string; code?: number } {
  const wanted = names.split(',').map((name) => name.trim());
  const unknown = wanted.find((name) => !(name in fields));
  if (unknown !== undefined) return failure(`Field "${unknown}" is not a valid field to query.\n`, 2);
  const options = format.split(',');
  if (!options.includes('csv')) return failure('"--format=" switch is missing. Please specify it, for example --format=csv', 1);
  const units = !options.includes('nounits');
  const rows = items.map((item) => wanted.map((name) => `${fields[name].read(item)}${units && fields[name].unit ? ` ${fields[name].unit}` : ''}`).join(', '));
  const header = wanted.map((name) => `${name}${fields[name].unit ? ` [${fields[name].unit}]` : ''}`).join(', ');
  return { out: joined(options.includes('noheader') ? rows : [header, ...rows]) };
}

const ROUNDS = 5;

const VALUED = ['query-gpu', 'query-compute-apps', 'format', 'loop', 'id', 'l', 'i', 'c', 's', 'd', 'lms'];
const KNOWN = new Set([...VALUED, 'L', 'm', 'list-gpus', 'h', 'help', 'q', 'version']);

export function smi(machine: Machine, inside: boolean): Command {
  return (ctx, args) => {
    const all = machine.cards.map((_, index) => index);
    const [verb] = args;
    if (verb === 'topo') return { out: topology(machine) };
    if (verb === 'pmon' || verb === 'dmon') return monitor(ctx, machine, verb, args.slice(1), inside);
    if (verb !== undefined && !verb.startsWith('-')) return failure(`Invalid combination of input arguments. Please run 'nvidia-smi -h' for help.\n`, 1);
    const options = flags(args, VALUED);
    const strange = args.find((arg) => arg.startsWith('-') && !KNOWN.has(arg.replace(/^--?/, '').split('=')[0].slice(0, arg.startsWith('--') ? undefined : 1)));
    if (strange !== undefined) return failure(`Option "${strange}" is not recognized. Please run 'nvidia-smi -h' for help.\n`, 1);
    if (options.has('h', 'help')) return { out: 'NVIDIA System Management Interface\n\nIn this lab: nvidia-smi, -L, -i ID, -l SECONDS, --query-gpu=FIELDS --format=csv,\n--query-compute-apps=FIELDS --format=csv, pmon, dmon, topo -m\n\nFields: ' + Object.keys(FIELDS).join(' ') + '\n' };
    if (options.has('q')) return failure('nvidia-smi -q prints several hundred lines on a real machine. This lab leaves it out: ask for single values with --query-gpu=... --format=csv', 1);
    if (options.has('version')) return { out: `NVIDIA-SMI version  : ${DRIVER}\nNVML version        : ${DRIVER.slice(0, 6)}\nDRIVER version      : ${DRIVER}\nCUDA Version        : ${CUDA}\n` };
    const id = options.value('i', 'id');
    const cards = id === undefined ? all : id.split(',').map(Number);
    if (cards.some((card) => !all.includes(card))) return failure('No devices were found', 6);
    ctx.world.facts.add(inside ? 'saw:gpu-in-container' : 'saw:gpu');
    const users = () => {
      if (!inside && cards.some((card) => usersOf(machine, card).length > 0)) ctx.world.facts.add('saw:gpu-user');
    };
    const once = (): { out?: string; err?: string; code?: number } => {
      if (options.has('L', 'list-gpus')) return { out: joined(cards.map((card) => `GPU ${card}: ${machine.cards[card].name} (UUID: ${uuidOf(card)})`)) };
      const fields = options.value('query-gpu');
      if (fields !== undefined) return csv(fields, options.value('format') ?? '', Object.fromEntries(Object.entries(FIELDS).map(([name, field]) => [name, { ...field, read: (card: number) => field.read(machine, card) }])), cards);
      const apps = options.value('query-compute-apps');
      if (apps !== undefined) {
        users();
        const items = inside ? [] : cards.flatMap((card) => usersOf(machine, card).map((process) => ({ card, process })));
        return csv(apps, options.value('format') ?? '', Object.fromEntries(Object.entries(APP_FIELDS).map(([name, field]) => [name, { ...field, read: (app: App) => field.read(app, machine) }])), items);
      }
      users();
      return { out: table(machine, cards, inside) };
    };
    const every = options.value('l', 'loop');
    if (every === undefined || !ctx.tty) return once();
    let out = '';
    for (let round = 0; round < ROUNDS; round++) {
      if (round > 0) ctx.session.advance(Math.min(60, Math.max(1, Number(every) || 5)) * 1000);
      const result = once();
      if (result.err) return result;
      out += result.out ?? '';
    }
    return { out: `${out}^C\n` };
  };
}

function monitor(ctx: Ctx, machine: Machine, verb: string, args: string[], inside: boolean) {
  const options = flags(args, ['c', 'd', 's', 'i']);
  const rounds = Math.min(20, Math.max(1, Number(options.value('c') ?? ROUNDS) || 1));
  const cards = machine.cards.map((_, index) => index).filter((card) => options.value('i') === undefined || options.value('i')?.split(',').includes(String(card)));
  const lines = verb === 'pmon' ? ['# gpu         pid   type     sm    mem    enc    dec    jpg    ofa    command ', '# Idx           #    C/G      %      %      %      %      %      %    name '] : ['# gpu    pwr  gtemp  mtemp     sm    mem    enc    dec    jpg    ofa ', '# Idx      W      C      C      %      %      %      %      %      % '];
  const gap = (value: string | number, width: number) => String(value).padStart(width);
  for (let round = 0; round < rounds; round++) {
    if (round > 0 && ctx.tty) ctx.session.advance(Math.min(10, Math.max(1, Number(options.value('d')) || 1)) * 1000);
    for (const card of cards) {
      if (verb === 'dmon') {
        lines.push(`${gap(card, 5)}${gap(machine.watts(card), 7)}${gap(machine.celsius(card), 7)}${gap('-', 7)}${gap(percent(machine.load(card)), 7)}${gap(memoryLoad(machine, card), 7)}${gap(0, 7)}${gap(0, 7)}${gap(0, 7)}${gap(0, 7)}`);
        continue;
      }
      const users = inside ? [] : usersOf(machine, card);
      if (users.length > 0) ctx.world.facts.add('saw:gpu-user');
      else lines.push(`${gap(card, 5)}${gap('-', 12)}${gap('-', 7)}${gap('-', 7)}${gap('-', 7)}${gap('-', 7)}${gap('-', 7)}${gap('-', 7)}${gap('-', 7)}    -`);
      for (const entry of users) {
        const load = entry.load.get(card) ?? 0;
        const [busy, memory] = load > 0 ? [percent(load), percent(load * 0.7)] : ['-', '-'];
        lines.push(`${gap(card, 5)}${gap(entry.pid, 12)}${gap('C', 7)}${gap(busy, 7)}${gap(memory, 7)}${gap('-', 7)}${gap('-', 7)}${gap('-', 7)}${gap('-', 7)}    ${entry.title.split('/').at(-1)?.slice(0, 15)}`);
      }
    }
  }
  return { out: joined(lines) };
}

function topology(machine: Machine): string {
  const cards = machine.cards.map((_, index) => index);
  return joined([
    `\t${cards.map((card) => `GPU${card}`).join('\t')}\tCPU Affinity\tNUMA Affinity\tGPU NUMA ID`,
    ...cards.map((card) => `GPU${card}\t${cards.map((other) => (other === card ? ' X ' : 'PHB')).join('\t')}\t0-31\t0\t\tN/A`),
    '',
    'Legend:',
    '',
    '  X    = Self',
    '  SYS  = Connection traversing PCIe as well as the SMP interconnect between NUMA nodes (e.g., QPI/UPI)',
    '  NODE = Connection traversing PCIe as well as the interconnect between PCIe Host Bridges within a NUMA node',
    '  PHB  = Connection traversing PCIe as well as a PCIe Host Bridge (typically the CPU)',
    '  PXB  = Connection traversing multiple PCIe bridges (without traversing the PCIe Host Bridge)',
    '  PIX  = Connection traversing at most a single PCIe bridge',
    '  NV#  = Connection traversing a bonded set of # NVLinks',
  ]);
}

const RUNTIME = { nvidia: { args: [], path: 'nvidia-container-runtime' } };

/** `nvidia-ctk runtime configure --runtime=docker` writes the runtime into the file of Docker. */
const ctk: Command = (ctx, args) => {
  const options = flags(args, ['runtime', 'config']);
  if (options.has('version', 'v')) return { out: 'NVIDIA Container Toolkit CLI version 1.20.3\n' };
  if (options.rest.join(' ') !== 'runtime configure') return failure('nvidia-ctk: in this lab only `nvidia-ctk runtime configure --runtime=docker` is available');
  if (options.value('runtime') !== undefined && options.value('runtime') !== 'docker') return failure(`level=error msg="unrecognized runtime '${options.value('runtime')}'"`);
  if (ctx.user !== 'root') return failure(`level=error msg="unable to flush config: failed to open ${DAEMON_FILE}: permission denied"`);
  let before: Record<string, unknown> = {};
  if (ctx.host.fs.exists(DAEMON_FILE)) {
    try {
      before = JSON.parse(readFile(ctx, DAEMON_FILE)) as Record<string, unknown>;
    } catch {
      return failure(`level=error msg="unable to load config: ${DAEMON_FILE} is not valid JSON"`);
    }
  }
  ctx.host.fs.seed({ [DAEMON_FILE]: { content: `${JSON.stringify({ ...before, runtimes: { ...(before.runtimes as object | undefined), ...RUNTIME } }, null, 4)}\n`, mtime: ctx.world.now } });
  return { out: `level=info msg="Config file: ${DAEMON_FILE}"\nlevel=info msg="Wrote updated config to ${DAEMON_FILE}"\nlevel=info msg="It is recommended that docker daemon be restarted."\n` };
};

export const nvidiaCommands = (lab: GpuLab): Record<string, Command> => ({ 'nvidia-smi': smi(lab.machine, false), 'nvidia-ctk': ctk });
