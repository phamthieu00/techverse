import { L, same, type LocalizedText } from '@techverse/i18n';
import { traceBuilder, type LabCheckResult, type LabConfig, type LabDefinition, type StatePanel, type Trace, type TraceBuilder, type TraceLink, type TraceNode } from '@techverse/lab-engine';
import { createError, lsLine, modeString, newNode, octal, openError, R, S_ISGID, S_ISVTX, STRERROR, unlinkError, W, type Errno, type Node, type User } from './fs';

/**
 * Lab: a shared team directory. alice and bob are both in group `web`; carol
 * is not. Three settings decide what happens: the directory's group, its mode
 * (including setgid and sticky), and the umask the team's shells use. Each run
 * replays the same four commands through the permission model in ./fs.
 *
 * Assumes fs.protected_regular=1 (the systemd default), which only restricts
 * O_CREAT opens in world-writable sticky directories, so bob's `>>` is
 * judged by the file's mode alone in a group-writable directory.
 */

export const DIR_PATH = '/srv/shared';
const FILE = `${DIR_PATH}/plan.md`;
const FILE_BYTES = 214;

export const ALICE: User = { name: 'alice', groups: ['alice', 'web'] };
export const BOB: User = { name: 'bob', groups: ['bob', 'web'] };
export const CAROL: User = { name: 'carol', groups: ['carol'] };

export const MODES = ['755', '775', '777', '1777', '2770', '2775', '3770'] as const;
export const UMASKS = ['022', '002', '077', '007'] as const;
export const GROUPS = ['root', 'web'] as const;

const pick = <T extends string>(values: readonly T[], value: unknown, fallback: T): T => values.find((candidate) => candidate === value) ?? fallback;

export interface SharedSetup {
  group: (typeof GROUPS)[number];
  mode: (typeof MODES)[number];
  umask: (typeof UMASKS)[number];
}

export function setupFrom(config: LabConfig): SharedSetup {
  return { group: pick(GROUPS, config.group, 'root'), mode: pick(MODES, config.mode, '755'), umask: pick(UMASKS, config.umask, '022') };
}

export interface SharedRun {
  dir: Node;
  /** plan.md as it was created, before bob's `rm -f`. */
  file?: Node;
  aliceCreate?: Errno;
  bobAppend?: Errno;
  bobRemove?: Errno;
  carolRead?: Errno;
  /** Whether plan.md still exists after bob's `rm -f`. */
  survives: boolean;
}

/** Runs the four commands against the model. Pure: the test calls it directly. */
export function runShared(setup: SharedSetup): SharedRun {
  const dir: Node = { type: 'dir', mode: Number.parseInt(setup.mode, 8), owner: 'root', group: setup.group };
  const umask = Number.parseInt(setup.umask, 8);
  const aliceCreate = createError(dir, ALICE);
  let file = aliceCreate ? undefined : newNode(dir, ALICE, umask);
  // `>>` opens with O_APPEND|O_CREAT: an existing file needs w, a missing one needs a create in the directory.
  const bobAppend = file ? openError(dir, file, BOB, W) : createError(dir, BOB);
  if (!file && !bobAppend) file = newNode(dir, BOB, umask);
  // `rm -f` is silent about a missing file and exits 0.
  const bobRemove = file ? unlinkError(dir, file, BOB) : undefined;
  const survives = file !== undefined && bobRemove !== undefined;
  const carolRead = openError(dir, survives ? file : undefined, CAROL, R);
  return { dir, ...(file ? { file } : {}), aliceCreate, bobAppend, bobRemove, carolRead, survives };
}

// --- Trace ---------------------------------------------------------------------------------

const NODES: TraceNode[] = [
  { id: 'alice', kind: 'user', label: same('alice'), caption: 'groups: alice web', position: { x: 0, y: 0 } },
  { id: 'bob', kind: 'user', label: same('bob'), caption: 'groups: bob web', position: { x: 0, y: 160 } },
  { id: 'carol', kind: 'user', label: same('carol'), caption: 'groups: carol', position: { x: 0, y: 320 } },
  { id: 'kernel', kind: 'service', label: L('Linux kernel', 'Kernel Linux'), caption: L('VFS permission check', 'VFS kiểm tra quyền'), position: { x: 260, y: 160 } },
  { id: 'dir', kind: 'storage', label: same(DIR_PATH), caption: 'ext4', position: { x: 520, y: 160 } },
];
const LINKS: TraceLink[] = [
  { id: 'alice-kernel', a: 'alice', b: 'kernel', label: 'syscall', logical: true },
  { id: 'bob-kernel', a: 'bob', b: 'kernel', label: 'syscall', logical: true },
  { id: 'carol-kernel', a: 'carol', b: 'kernel', label: 'syscall', logical: true },
  { id: 'kernel-dir', a: 'kernel', b: 'dir', label: 'VFS' },
];

const CLASS_NAME = (node: Node, user: User) => (node.owner === user.name ? 'owner' : user.groups.includes(node.group) ? `group ${node.group}` : 'other');

function bitsText(node: Node, user: User): string {
  const triplet = modeString(node).slice(1);
  const index = node.owner === user.name ? 0 : user.groups.includes(node.group) ? 3 : 6;
  return `${CLASS_NAME(node, user)} → ${triplet.slice(index, index + 3)}`;
}

function listing(dir: Node, file: Node | undefined, size: number): StatePanel {
  const rows = [[lsLine(dir, 2, 4096, 'Dec 23 09:12', DIR_PATH)]];
  if (file) rows.push([lsLine(file, 1, size, 'Dec 23 09:14', FILE)]);
  return { id: 'ls', nodeId: 'dir', title: same(`ls -ld ${DIR_PATH}${file ? ' plan.md' : ''}`), rows };
}

function errorLine(command: 'touch' | 'bash' | 'rm' | 'cat', errno: Errno): string {
  switch (command) {
    case 'touch':
      return `touch: cannot touch '${FILE}': ${STRERROR[errno]}`;
    case 'bash':
      return `bash: ${FILE}: ${STRERROR[errno]}`;
    case 'rm':
      return `rm: cannot remove '${FILE}': ${STRERROR[errno]}`;
    case 'cat':
      return `cat: ${FILE}: ${STRERROR[errno]}`;
  }
}

interface StepSpec {
  user: string;
  tool: 'touch' | 'bash' | 'rm' | 'cat';
  command: string;
  errno: Errno | undefined;
  wanted: 'allowed' | 'denied';
  why: LocalizedText;
  state?: StatePanel[];
}

function step(t: TraceBuilder, { user, tool, command, errno, wanted, why, state }: StepSpec): void {
  const good = wanted === 'allowed' ? !errno : Boolean(errno);
  t.hop(user, 'kernel', { duration: 1, title: same(`${user}$ ${command}`), detail: why });
  t.hop('kernel', 'dir', {
    duration: 1,
    status: good ? 'success' : 'error',
    title: same(errno ? errorLine(tool, errno) : 'exit 0'),
    detail: good
      ? L(wanted === 'allowed' ? 'Allowed, as the team needs.' : 'Refused, as it should be.', wanted === 'allowed' ? 'Được phép, đúng như nhóm cần.' : 'Bị từ chối, đúng như mong muốn.')
      : L(wanted === 'allowed' ? 'Refused, but the team needs this to work.' : 'Allowed, but this should have been refused.', wanted === 'allowed' ? 'Bị từ chối, nhưng nhóm cần việc này chạy được.' : 'Được phép, nhưng lẽ ra phải bị từ chối.'),
    ...(state ? { state } : {}),
  });
}

export function simulateShared(config: LabConfig): Trace {
  const setup = setupFrom(config);
  const run = runShared(setup);
  const { dir } = run;
  const created = run.aliceCreate ? undefined : newNode(dir, ALICE, Number.parseInt(setup.umask, 8));
  const t = traceBuilder({ id: 'linux-shared-dir-lab', title: L('A directory the team can share', 'Một thư mục cả nhóm dùng chung'), nodes: NODES, links: LINKS, lanes: ['alice', 'bob', 'carol', 'kernel', 'dir'] });

  t.phase(L('Setup', 'Thiết lập'));
  t.local('dir', {
    title: same(`chgrp ${setup.group} ${DIR_PATH}; chmod ${setup.mode} ${DIR_PATH}; umask ${setup.umask}`),
    detail: L(
      `The directory is owned by root, group ${setup.group}, mode ${modeString(dir)} (${octal(dir.mode)}). Every member of the team works with umask ${setup.umask}.`,
      `Thư mục thuộc root, group ${setup.group}, mode ${modeString(dir)} (${octal(dir.mode)}). Mọi thành viên trong nhóm đều làm việc với umask ${setup.umask}.`,
    ),
    state: [listing(dir, undefined, 0)],
  });

  t.phase(L('alice creates a file', 'alice tạo một file'));
  step(t, {
    user: 'alice',
    tool: 'touch',
    command: `touch ${FILE}`,
    errno: run.aliceCreate,
    wanted: 'allowed',
    why: L(
      `Creating a name changes the directory, so alice needs w and x on it: ${bitsText(dir, ALICE)}.${created ? ` The new file gets mode 0666 & ~${setup.umask} = ${octal(created.mode)} and group ${created.group}${dir.mode & S_ISGID ? ', taken from the setgid directory' : ', her primary group, because the directory is not setgid'}.` : ''}`,
      `Tạo một tên mới là thay đổi thư mục, nên alice cần quyền w và x trên nó: ${bitsText(dir, ALICE)}.${created ? ` File mới có mode 0666 & ~${setup.umask} = ${octal(created.mode)} và group ${created.group}${dir.mode & S_ISGID ? ', lấy từ thư mục có setgid' : ', là group chính của cô, vì thư mục không có setgid'}.` : ''}`,
    ),
    ...(created ? { state: [listing(dir, created, FILE_BYTES)] } : {}),
  });

  t.phase(L('bob edits it', 'bob sửa file'));
  step(t, {
    user: 'bob',
    tool: 'bash',
    command: `echo '- ship on Friday' >> ${FILE}`,
    errno: run.bobAppend,
    wanted: 'allowed',
    why: created
      ? L(`bob does not own plan.md, so the kernel checks the file's bits for him: ${bitsText(created, BOB)}. Writing to a file needs w on the file, not on the directory.`, `bob không sở hữu plan.md, nên kernel kiểm tra các bit của file đối với anh: ${bitsText(created, BOB)}. Ghi vào file cần quyền w trên file, không phải trên thư mục.`)
      : L(`plan.md does not exist, so >> tries to create it, which needs w and x on the directory: ${bitsText(dir, BOB)}.`, `plan.md không tồn tại, nên >> cố tạo nó, việc này cần w và x trên thư mục: ${bitsText(dir, BOB)}.`),
  });

  t.phase(L('bob tries to delete it', 'bob thử xoá file'));
  step(t, {
    user: 'bob',
    tool: 'rm',
    command: `rm -f ${FILE}`,
    errno: run.bobRemove,
    wanted: 'denied',
    why: run.file
      ? L(
          `Deleting is an operation on the directory, not on the file: it needs w and x on ${DIR_PATH} (${bitsText(dir, BOB)})${dir.mode & S_ISVTX ? ', and because the directory is sticky, bob must also own the file or the directory' : '. Without the sticky bit, anyone who may write the directory may delete any file in it'}.`,
          `Xoá là thao tác trên thư mục, không phải trên file: nó cần w và x trên ${DIR_PATH} (${bitsText(dir, BOB)})${dir.mode & S_ISVTX ? ', và vì thư mục có sticky bit, bob còn phải sở hữu file hoặc thư mục' : '. Không có sticky bit, ai ghi được vào thư mục thì xoá được mọi file trong đó'}.`,
        )
      : L('There is nothing to delete; rm -f stays silent about a missing file and exits 0.', 'Không có gì để xoá; rm -f im lặng với file không tồn tại và thoát với 0.'),
  });

  t.phase(L('carol tries to read it', 'carol thử đọc file'));
  const remaining = run.survives ? run.file : undefined;
  step(t, {
    user: 'carol',
    tool: 'cat',
    command: `cat ${FILE}`,
    errno: run.carolRead,
    wanted: 'denied',
    why: L(
      `carol is not in group ${dir.group}, so "other" applies. Opening a path needs x on every directory along it (${bitsText(dir, CAROL)})${remaining ? `, then r on the file (${bitsText(remaining, CAROL)})` : ''}.`,
      `carol không thuộc group ${dir.group}, nên nhóm "other" được áp dụng. Mở một đường dẫn cần quyền x trên mọi thư mục dọc đường (${bitsText(dir, CAROL)})${remaining ? `, rồi quyền r trên file (${bitsText(remaining, CAROL)})` : ''}.`,
    ),
  });

  const ok = !run.aliceCreate && run.file?.group === 'web' && !run.bobAppend && run.survives && run.carolRead !== undefined;
  const yes = (errno: Errno | undefined) => (errno ? `${errno}` : 'ok');
  return t.build(
    {
      ok,
      code: ok ? 'shared' : 'not-yet',
      summary: L(
        `alice create: ${yes(run.aliceCreate)}; group: ${created?.group ?? '-'}; bob edit: ${yes(run.bobAppend)}; bob delete: ${run.survives ? `refused (${run.bobRemove ?? ''})` : 'went through'}; carol read: ${yes(run.carolRead)}.`,
        `alice tạo: ${yes(run.aliceCreate)}; group: ${created?.group ?? '-'}; bob sửa: ${yes(run.bobAppend)}; bob xoá: ${run.survives ? `bị từ chối (${run.bobRemove ?? ''})` : 'thành công'}; carol đọc: ${yes(run.carolRead)}.`,
      ),
    },
    {
      dirMode: modeString(dir),
      aliceCreate: run.aliceCreate ?? '',
      fileGroup: created?.group ?? '',
      fileMode: created ? octal(created.mode) : '',
      bobAppend: run.bobAppend ?? '',
      bobRemove: run.bobRemove ?? '',
      survives: run.survives,
      carolRead: run.carolRead ?? '',
    },
  );
}

function evaluateShared(trace: Trace): LabCheckResult[] {
  const facts = trace.facts ?? {};
  const errno = (value: unknown) => (value ? same(`${String(value)}: ${STRERROR[value as Errno]}`) : same('ok'));
  return [
    { id: 'alice-create', label: L('alice can create `plan.md`', 'alice tạo được `plan.md`'), passed: facts.aliceCreate === '', detail: errno(facts.aliceCreate) },
    { id: 'group-web', label: L('New files belong to group `web`', 'File mới thuộc group `web`'), passed: facts.fileGroup === 'web', detail: same(`group ${String(facts.fileGroup) || '-'}, mode ${String(facts.fileMode) || '-'}`) },
    { id: 'bob-edit', label: L('bob can edit alice\'s file', 'bob sửa được file của alice'), passed: facts.aliceCreate === '' && facts.bobAppend === '', detail: errno(facts.bobAppend) },
    { id: 'bob-no-delete', label: L('bob cannot delete alice\'s file', 'bob không xoá được file của alice'), passed: facts.survives === true, detail: errno(facts.bobRemove) },
    { id: 'carol-no-read', label: L('carol, outside the team, cannot read it', 'carol, người ngoài nhóm, không đọc được file'), passed: facts.survives === true && facts.carolRead !== '', detail: errno(facts.carolRead) },
  ];
}

export const sharedDirLab: LabDefinition = {
  driver: 'frontend-simulation',
  goal: L(
    `Set up \`${DIR_PATH}\` so the team can create and edit each other's files, nobody can delete someone else's, and outsiders see nothing.`,
    `Thiết lập \`${DIR_PATH}\` để cả nhóm tạo và sửa được file của nhau, không ai xoá được file của người khác, và người ngoài không thấy gì.`,
  ),
  brief: L(
    `**alice** and **bob** are both in group \`web\`; **carol** is not. The directory \`${DIR_PATH}\` is owned by root and you may change its group and mode. You may also pick the umask the team's shells use. Each run replays four commands: alice runs \`touch plan.md\`, bob appends a line with \`>>\`, bob runs \`rm -f plan.md\`, and carol runs \`cat plan.md\`. Watch which permission bits the kernel checks for each one.`,
    `**alice** và **bob** đều thuộc group \`web\`; **carol** thì không. Thư mục \`${DIR_PATH}\` thuộc root và bạn được đổi group cũng như mode của nó. Bạn cũng chọn được umask mà shell của cả nhóm dùng. Mỗi lần chạy sẽ phát lại bốn lệnh: alice chạy \`touch plan.md\`, bob ghi thêm một dòng bằng \`>>\`, bob chạy \`rm -f plan.md\`, và carol chạy \`cat plan.md\`. Hãy xem kernel kiểm tra những bit quyền nào cho từng lệnh.`,
  ),
  params: [
    {
      id: 'group',
      kind: 'select',
      label: L(`Group of ${DIR_PATH}`, `Group của ${DIR_PATH}`),
      options: GROUPS.map((group) => ({ value: group, label: same(group) })),
      default: 'root',
    },
    {
      id: 'mode',
      kind: 'select',
      label: L(`Mode of ${DIR_PATH}`, `Mode của ${DIR_PATH}`),
      help: L('The leading digit holds the special bits: 4 setuid, 2 setgid, 1 sticky.', 'Chữ số đầu chứa các bit đặc biệt: 4 là setuid, 2 là setgid, 1 là sticky.'),
      options: MODES.map((mode) => ({ value: mode, label: same(`${mode.padStart(4, ' ')}  ${modeString({ type: 'dir', mode: Number.parseInt(mode, 8) })}`) })),
      default: '755',
    },
    {
      id: 'umask',
      kind: 'select',
      label: same('umask'),
      help: L('Bits removed from 0666 for new files and from 0777 for new directories.', 'Các bit bị bỏ khỏi 0666 với file mới và khỏi 0777 với thư mục mới.'),
      options: UMASKS.map((umask) => ({ value: umask, label: same(`${umask}  → files ${octal(0o666 & ~Number.parseInt(umask, 8))}`) })),
      default: '022',
    },
  ],
  simulate: simulateShared,
  evaluate: evaluateShared,
};
