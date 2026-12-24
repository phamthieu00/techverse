import { L, same } from '@techverse/i18n';
import { traceBuilder, type Label, type LabCheckResult, type LabConfig, type LabDefinition, type Trace, type TraceBuilder, type TraceLink, type TraceNode } from '@techverse/lab-engine';
import { DEV, lsLine, modeString, octal, resolveCommand, unsafeEntries, type FileEntry, type Resolution } from './shell';

/**
 * Lab: make `deploy` run the new release. Two things decide which file runs:
 * the order of PATH, and whether the file is executable for this user. A
 * non-executable match is skipped silently, so the old release keeps running
 * until both are right. The working directory holds a planted `ls`, which is
 * what an empty or "." entry in PATH would find.
 */

export const DEFAULT_PATH = '/usr/local/sbin:/usr/local/bin:/usr/sbin:/usr/bin:/sbin:/bin';
const CWD = '/srv/uploads';
const NEW_DEPLOY = '/opt/tools/bin/deploy';
const LISTING = 'invoice-0193.pdf  ls  photo-2214.jpg';

function files(deployMode: number): FileEntry[] {
  return [
    { path: '/usr/bin/ls', mode: 0o755, owner: 'root', group: 'root', size: 138208, prints: LISTING },
    { path: '/usr/local/bin/deploy', mode: 0o755, owner: 'root', group: 'root', size: 18432, prints: 'deploy 1.4.2' },
    { path: NEW_DEPLOY, mode: deployMode, owner: 'root', group: 'root', size: 21904, prints: 'deploy 2.0.1' },
    // Someone uploaded an executable called `ls`. It prints a normal listing and quietly copies ~/.ssh.
    { path: `${CWD}/ls`, mode: 0o755, owner: 'www-data', group: 'www-data', size: 412, prints: LISTING },
  ];
}

const MODES = ['644', '744', '755'] as const;

/** Accepts `PATH=…`, `export PATH="…"` or a bare value, and expands `$PATH`. */
export function parsePathInput(input: string): string {
  let value = input.trim().replace(/^export\s+/, '').replace(/^PATH=/, '');
  if ((value.startsWith('"') && value.endsWith('"')) || (value.startsWith("'") && value.endsWith("'"))) {
    const single = value.startsWith("'");
    value = value.slice(1, -1);
    if (single) return value;
  }
  return value.replace(/\$\{PATH\}|\$PATH\b/g, DEFAULT_PATH);
}

const NODES: TraceNode[] = [
  { id: 'shell', kind: 'process', label: L('Your shell', 'Shell của bạn'), caption: `bash · ${DEV.name} · cwd ${CWD}`, position: { x: 0, y: 120 } },
  { id: 'kernel', kind: 'service', label: L('Linux kernel', 'Kernel Linux'), caption: L('execve · permission check', 'execve · kiểm tra quyền'), position: { x: 240, y: 120 } },
  { id: 'program', kind: 'process', label: L('The program', 'Chương trình'), caption: L('child process', 'tiến trình con'), position: { x: 480, y: 120 } },
];
const LINKS: TraceLink[] = [
  { id: 'shell-kernel', a: 'shell', b: 'kernel', label: 'syscall', logical: true },
  { id: 'kernel-program', a: 'kernel', b: 'program', label: 'execve', logical: true },
];

const RESULT_TEXT: Record<string, Label> = {
  missing: 'ENOENT',
  'not executable': L('no x for dev → skip', 'dev không có x → bỏ qua'),
  found: L('executable → run', 'thực thi được → chạy'),
};

function runCommand(t: TraceBuilder, command: string, name: string, path: string, all: FileEntry[]): Resolution {
  const resolution = resolveCommand(name, path, CWD, all, DEV);
  t.phase(same(`$ ${command}`));
  t.local('shell', {
    duration: 2,
    title: L(`Look up "${name}" in PATH`, `Tìm "${name}" trong PATH`),
    detail: L(
      `The name has no slash, so bash tries each PATH entry from left to right and takes the first file it may execute. An empty entry or "." means the current directory, ${CWD}.`,
      `Tên lệnh không có dấu gạch chéo, nên bash thử từng mục trong PATH từ trái sang phải và lấy file đầu tiên nó được phép thực thi. Một mục rỗng hoặc "." nghĩa là thư mục hiện tại, ${CWD}.`,
    ),
    state: [
      {
        id: `lookup-${name}`,
        nodeId: 'shell',
        title: L(`PATH search for ${name}`, `Tìm ${name} theo PATH`),
        columns: ['#', L('entry', 'mục'), L('candidate', 'đường dẫn thử'), L('result', 'kết quả')],
        rows: resolution.probes.map((probe, index) => [String(index + 1), probe.entry === '' ? L('(empty)', '(rỗng)') : probe.entry, probe.candidate, RESULT_TEXT[probe.result] ?? probe.result]),
      },
    ],
  });
  const file = resolution.file;
  if (!file) {
    t.local('shell', {
      status: 'error',
      title: same(`${name}: command not found (127)`),
      detail: L('No PATH entry holds a file with this name, so bash reports it and sets $? to 127.', 'Không mục nào trong PATH có file mang tên này, nên bash báo lỗi và đặt $? thành 127.'),
    });
    return resolution;
  }
  const denied = resolution.outcome === 'permission-denied';
  t.hop('shell', 'kernel', {
    status: denied ? 'error' : 'delivered',
    title: same(`execve("${file.path}") = ${denied ? '-1 EACCES' : '0'}`),
    detail: denied
      ? L(
          `Nothing executable was found, so bash falls back to the first match and tries it anyway. The kernel checks the mode ${modeString(file.mode)} (${octal(file.mode)}): ${DEV.name} is neither the owner nor in group ${file.group}, and "other" has no x bit. bash prints Permission denied and sets $? to 126.`,
          `Không tìm thấy file nào chạy được, nên bash quay lại file khớp đầu tiên và vẫn thử chạy. Kernel kiểm tra mode ${modeString(file.mode)} (${octal(file.mode)}): ${DEV.name} không phải chủ sở hữu, cũng không thuộc group ${file.group}, và nhóm "other" không có bit x. bash in Permission denied và đặt $? thành 126.`,
        )
      : L(
          `After fork(), the child execs ${file.path} (owner ${file.owner}, mode ${modeString(file.mode)}).`,
          `Sau fork(), tiến trình con exec ${file.path} (chủ sở hữu ${file.owner}, mode ${modeString(file.mode)}).`,
        ),
    duration: 1,
  });
  if (!denied) {
    t.hop('kernel', 'program', {
      status: file.owner === 'root' ? 'success' : 'error',
      title: same(resolution.output),
      detail:
        file.owner === 'root'
          ? L(`${file.path} runs and prints its output.`, `${file.path} chạy và in kết quả.`)
          : L(
              `This is not /usr/bin/ls: it is a file in ${CWD} owned by ${file.owner}. It prints a normal listing, so nothing looks wrong, but it runs with your privileges.`,
              `Đây không phải /usr/bin/ls: đây là một file trong ${CWD} do ${file.owner} sở hữu. Nó in ra danh sách bình thường nên chẳng có gì trông bất thường, nhưng nó chạy với quyền của bạn.`,
            ),
      duration: 3,
    });
  }
  return resolution;
}

export function simulatePath(config: LabConfig): Trace {
  const path = parsePathInput(typeof config.path === 'string' ? config.path : DEFAULT_PATH);
  const modeText = MODES.find((mode) => mode === config.deployMode) ?? '644';
  const mode = Number.parseInt(modeText, 8);
  const all = files(mode);
  const t = traceBuilder({ id: 'linux-path-lab', title: L('Which deploy runs?', 'deploy nào được chạy?'), nodes: NODES, links: LINKS, lanes: ['shell', 'kernel', 'program'] });

  t.phase(L('Setup', 'Thiết lập'));
  t.local('shell', {
    title: same(`PATH=${path}`),
    detail: same(`$ ls -l ${NEW_DEPLOY}\n${lsLine(all[2] as FileEntry, NEW_DEPLOY, 'Dec 22 09:41')}`),
  });

  const deploy = runCommand(t, 'deploy --version', 'deploy', path, all);
  const ls = runCommand(t, 'ls', 'ls', path, all);
  const unsafe = unsafeEntries(path);

  const ok = deploy.file?.path === NEW_DEPLOY && deploy.status === 0 && ls.file?.path === '/usr/bin/ls' && unsafe.length === 0;
  return t.build(
    {
      ok,
      code: ok ? 'as-intended' : 'not-yet',
      summary: L(
        `deploy → ${deploy.file?.path ?? 'not found'} ("${deploy.output}"); ls → ${ls.file?.path ?? 'not found'}; ${unsafe.length} unsafe PATH entries.`,
        `deploy → ${deploy.file?.path ?? 'không tìm thấy'} ("${deploy.output}"); ls → ${ls.file?.path ?? 'không tìm thấy'}; ${unsafe.length} mục PATH không an toàn.`,
      ),
    },
    {
      path,
      deployPath: deploy.file?.path ?? '',
      deployStatus: deploy.status,
      deployOutput: deploy.output,
      lsPath: ls.file?.path ?? '',
      unsafe: unsafe.length,
    },
  );
}

function evaluatePath(trace: Trace): LabCheckResult[] {
  const facts = trace.facts ?? {};
  return [
    {
      id: 'deploy-v2',
      label: L('`deploy --version` runs the new release, 2.0.1', '`deploy --version` chạy bản mới, 2.0.1'),
      passed: facts.deployPath === NEW_DEPLOY && facts.deployStatus === 0,
      detail: same(`${String(facts.deployOutput)} (exit ${String(facts.deployStatus)})`),
    },
    {
      id: 'ls-system',
      label: L('`ls` still runs /usr/bin/ls', '`ls` vẫn chạy /usr/bin/ls'),
      passed: facts.lsPath === '/usr/bin/ls',
      detail: same(`ls → ${String(facts.lsPath) || 'not found'}`),
    },
    {
      id: 'path-safe',
      label: L('PATH has no empty, "." or relative entries', 'PATH không có mục rỗng, "." hay đường dẫn tương đối'),
      passed: facts.unsafe === 0,
    },
  ];
}

export const pathLab: LabDefinition = {
  driver: 'frontend-simulation',
  goal: L('Make `deploy` run the new release from /opt/tools/bin, without breaking anything else or making the shell unsafe.', 'Làm cho `deploy` chạy bản mới trong /opt/tools/bin, mà không làm hỏng thứ khác hay khiến shell kém an toàn.'),
  brief: L(
    `Release 2.0.1 of the deploy tool was downloaded to **${NEW_DEPLOY}**, but \`deploy --version\` still says 1.4.2: the old release lives in /usr/local/bin. You are user **dev**, working in **${CWD}**, a directory that accepts uploads from the web. Set PATH (you may write \`$PATH\` to mean the current value) and choose the file mode the new release should have. Each run executes \`deploy --version\` and \`ls\` and shows bash's lookup step by step.`,
    `Bản 2.0.1 của công cụ deploy đã được tải về **${NEW_DEPLOY}**, nhưng \`deploy --version\` vẫn báo 1.4.2: bản cũ nằm ở /usr/local/bin. Bạn là user **dev**, đang làm việc trong **${CWD}**, một thư mục nhận file upload từ web. Hãy đặt PATH (bạn có thể viết \`$PATH\` để chỉ giá trị hiện tại) và chọn mode cho file của bản mới. Mỗi lần chạy sẽ thực thi \`deploy --version\` và \`ls\`, đồng thời hiện từng bước tìm kiếm của bash.`,
  ),
  params: [
    {
      id: 'path',
      kind: 'text',
      label: same('PATH'),
      help: L('Directories separated by ":". Searched left to right; the first executable match wins.', 'Các thư mục phân cách bằng ":". Được tìm từ trái sang phải; file chạy được đầu tiên sẽ thắng.'),
      placeholder: '/opt/tools/bin:$PATH',
      default: DEFAULT_PATH,
    },
    {
      id: 'deployMode',
      kind: 'select',
      label: L(`Mode of ${NEW_DEPLOY} (owner root:root)`, `Mode của ${NEW_DEPLOY} (chủ sở hữu root:root)`),
      options: [
        { value: '644', label: same('644  -rw-r--r--') },
        { value: '744', label: same('744  -rwxr--r--') },
        { value: '755', label: same('755  -rwxr-xr-x') },
      ],
      default: '644',
    },
  ],
  simulate: simulatePath,
  evaluate: evaluatePath,
};
