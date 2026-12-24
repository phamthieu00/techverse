import { L, same, type LocalizedText } from '@techverse/i18n';
import { traceBuilder, type LabCheckResult, type LabConfig, type LabDefinition, type Trace, type TraceLink, type TraceNode } from '@techverse/lab-engine';
import { apply, cloneState, findObject, hasChanges, plan, renderPlan, stateList, summaryLine, type Cloud, type Config, type ResourceBlock } from './terraform';
import { filePanel, hcl, provision, terminalPanel, VPC } from './story';

/**
 * The refactor lab: the orders database moves from the root module into a
 * new `modules/postgres`, and in the same pull request its security group gets
 * a proper description. The learner picks how state follows the move and how
 * the security group is replaced; the model plans, applies, waits for RDS to
 * finish any deletion, and plans once more.
 *
 * Simplified: one module call, no `ignore_changes`, and an RDS deletion either
 * runs to the end or not at all.
 */

export type Move = 'none' | 'state-rm' | 'import' | 'moved';
export type Order = 'default' | 'cbd';
export type Naming = 'name' | 'name_prefix';

export interface RefactorSettings {
  move: Move;
  preventDestroy: boolean;
  order: Order;
  naming: Naming;
}

function pick<T extends string>(value: unknown, allowed: readonly T[], fallback: T): T {
  return typeof value === 'string' && (allowed as readonly string[]).includes(value) ? (value as T) : fallback;
}

export function refactorSettings(config: LabConfig): RefactorSettings {
  return {
    move: pick(config.move, ['none', 'state-rm', 'import', 'moved'] as const, 'none'),
    preventDestroy: config.preventDestroy !== false,
    order: pick(config.order, ['default', 'cbd'] as const, 'default'),
    naming: pick(config.naming, ['name', 'name_prefix'] as const, 'name'),
  };
}

const OLD_DB = 'aws_db_instance.orders';
const NEW_DB = 'module.database.aws_db_instance.this';
const SG = 'aws_security_group.db';
const OLD_DESCRIPTION = 'orders db';
const NEW_DESCRIPTION = 'Postgres for orders, from app subnets only';

const DB_ATTRS = { identifier: 'orders', engine: 'postgres', engine_version: '16.4', instance_class: 'db.t3.medium', allocated_storage: 100, skip_final_snapshot: true, vpc_security_group_ids: [`\${${SG}.id}`] };

const BEFORE: Config = {
  resources: [
    { address: SG, attrs: { name: 'orders-db', description: OLD_DESCRIPTION, vpc_id: VPC } },
    { address: OLD_DB, attrs: DB_ATTRS },
  ],
};

export function afterConfig(s: RefactorSettings): Config {
  const sg: ResourceBlock = {
    address: SG,
    attrs: { ...(s.naming === 'name' ? { name: 'orders-db' } : { name_prefix: 'orders-db-' }), description: NEW_DESCRIPTION, vpc_id: VPC },
    ...(s.order === 'cbd' ? { lifecycle: { createBeforeDestroy: true } } : {}),
  };
  const db: ResourceBlock = { address: NEW_DB, attrs: DB_ATTRS, ...(s.preventDestroy ? { lifecycle: { preventDestroy: true } } : {}) };
  return {
    resources: [sg, db],
    ...(s.move === 'moved' ? { moved: [{ from: OLD_DB, to: NEW_DB }] } : {}),
    ...(s.move === 'import' ? { imports: [{ to: NEW_DB, id: 'orders' }] } : {}),
  };
}

function rootTf(s: RefactorSettings, config: Config): string[] {
  const sg = config.resources.find((r) => r.address === SG);
  const lines = [...hcl(sg ? [sg] : []), '', 'module "database" {', '  source             = "./modules/postgres"', '  security_group_ids = [aws_security_group.db.id]', '}', '', 'output "db_endpoint" {', '  value = module.database.endpoint', '}'];
  if (s.move === 'moved') lines.push('', 'moved {', `  from = ${OLD_DB}`, `  to   = ${NEW_DB}`, '}');
  if (s.move === 'import') lines.push('', 'import {', `  to = ${NEW_DB}`, '  id = "orders"', '}');
  return lines;
}

function moduleTf(s: RefactorSettings): string[] {
  return [
    'variable "security_group_ids" {',
    '  type = list(string)',
    '}',
    '',
    'resource "aws_db_instance" "this" {',
    '  identifier             = "orders"',
    '  engine                 = "postgres"',
    '  engine_version         = "16.4"',
    '  instance_class         = "db.t3.medium"',
    '  allocated_storage      = 100',
    '  skip_final_snapshot    = true',
    '  vpc_security_group_ids = var.security_group_ids',
    ...(s.preventDestroy ? ['', '  lifecycle {', '    prevent_destroy = true', '  }'] : []),
    '}',
    '',
    'output "endpoint" {',
    '  value = aws_db_instance.this.endpoint',
    '}',
  ];
}

const NODES: TraceNode[] = [
  { id: 'you', kind: 'client', label: L('Your shell (terraform CLI)', 'Shell của bạn (terraform CLI)'), caption: 'envs/prod', position: { x: 0, y: 0 } },
  { id: 'backend', kind: 'storage', label: L('S3 backend (state)', 'S3 backend (state)'), caption: 's3://shop-tfstate/prod/terraform.tfstate', position: { x: 260, y: -150 } },
  { id: 'aws', kind: 'service', label: L('AWS: EC2 and RDS', 'AWS: EC2 và RDS'), caption: 'eu-central-1', position: { x: 520, y: 0 } },
  { id: 'db', kind: 'database', label: L('RDS instance orders', 'RDS instance orders'), caption: 'postgres 16.4', position: { x: 760, y: 0 } },
];

const LINKS: TraceLink[] = [
  { id: 'you-backend', a: 'you', b: 'backend', label: 'HTTPS' },
  { id: 'you-aws', a: 'you', b: 'aws', label: 'HTTPS' },
  { id: 'aws-db', a: 'aws', b: 'db', label: 'control plane', logical: true },
];

function describeDb(cloud: Cloud): string[] {
  const db = cloud.objects.filter((o) => o.type === 'aws_db_instance' && o.attrs.identifier === 'orders');
  if (db.length === 0) return ['', 'An error occurred (DBInstanceNotFound) when calling the DescribeDBInstances operation: DBInstance orders not found.'];
  return db.map((o) => {
    const sg = Array.isArray(o.attrs.vpc_security_group_ids) ? o.attrs.vpc_security_group_ids.join(',') : '';
    return `${o.id}\tavailable\t${sg}`;
  });
}

const MOVE_DETAIL: Record<Move, LocalizedText> = {
  none: L(
    `No hint for Terraform. State still has \`${OLD_DB}\`, which now has no resource block, so it is planned for destruction; \`${NEW_DB}\` has no state entry, so it is planned as a brand-new database with the same identifier.`,
    `Không có gợi ý nào cho Terraform. State vẫn có \`${OLD_DB}\`, giờ không còn resource block nào, nên bị lên kế hoạch xoá; \`${NEW_DB}\` chưa có mục nào trong state, nên được lên kế hoạch như một database hoàn toàn mới với cùng identifier.`,
  ),
  'state-rm': L(
    `\`terraform state rm\` made Terraform forget the database without touching it. Nothing is destroyed now, but \`${NEW_DB}\` has no state entry, so Terraform plans to create a second database called orders.`,
    `\`terraform state rm\` khiến Terraform quên database mà không động vào nó. Giờ không có gì bị xoá, nhưng \`${NEW_DB}\` chưa có mục nào trong state, nên Terraform lên kế hoạch tạo database thứ hai tên orders.`,
  ),
  import: L(
    `The \`import\` block adopts the running database at the new address. But the old address is still in state and still has no resource block, so it is planned for destruction too: two addresses, one database, and one of them is about to delete it.`,
    `Khối \`import\` nhận database đang chạy vào địa chỉ mới. Nhưng địa chỉ cũ vẫn còn trong state và vẫn không có resource block, nên cũng bị lên kế hoạch xoá: hai địa chỉ, một database, và một trong hai sắp xoá nó.`,
  ),
  moved: L(
    `The \`moved\` block renames the state entry before the diff, so the database is the same object at a new address: "(moved from ${OLD_DB})", and no create or destroy for it.`,
    `Khối \`moved\` đổi tên mục trong state trước khi so sánh, nên database vẫn là cùng một object ở địa chỉ mới: "(moved from ${OLD_DB})", và không có lệnh tạo hay xoá nào cho nó.`,
  ),
};

export function refactorLab(s: RefactorSettings): Trace {
  const { cloud, state: before } = provision(BEFORE, 52, 'shop-prod');
  const original = before.resources.find((r) => r.address === OLD_DB)?.id ?? '';
  const config = afterConfig(s);
  const t = traceBuilder({ id: 'terraform-refactor-lab', title: L('Move the database into a module', 'Chuyển database vào một module'), nodes: NODES, links: LINKS, lanes: ['you', 'backend', 'aws', 'db'] });

  t.phase(L('The pull request', 'Pull request'));
  t.local('you', {
    duration: 600,
    title: L('envs/prod/main.tf and modules/postgres/main.tf', 'envs/prod/main.tf và modules/postgres/main.tf'),
    detail: L(
      'The database block moves into `modules/postgres`, which takes the security group IDs as an input variable and returns the endpoint as an output. The security group stays in the root module and gets a proper description.',
      'Khối database được chuyển vào `modules/postgres`, module này nhận ID của security group qua một biến đầu vào và trả endpoint ra qua một output. Security group ở lại root module và được sửa mô tả cho đúng.',
    ),
    state: [filePanel('you', 'envs/prod/main.tf', rootTf(s, config)), filePanel('you', 'modules/postgres/main.tf', moduleTf(s), 'module')],
  });

  const state = cloneState(before);
  if (s.move === 'state-rm') {
    state.resources = state.resources.filter((r) => r.address !== OLD_DB);
    state.serial += 1;
    t.hop('you', 'backend', {
      duration: 200,
      title: same(`terraform state rm ${OLD_DB}`),
      detail: L('Removes the address from state and writes a new serial. The database itself keeps running; Terraform just stops knowing about it.', 'Xoá địa chỉ khỏi state và ghi một serial mới. Bản thân database vẫn chạy; Terraform chỉ không còn biết tới nó.'),
      state: [terminalPanel('you', `terraform state rm ${OLD_DB}`, [`Removed ${OLD_DB}`, 'Successfully removed 1 resource instance(s).'])],
    });
  }

  t.phase(same('terraform plan'));
  const p = plan(config, state, cloud);
  const sgChange = p.changes.find((c) => c.address === SG);
  const orphan = p.changes.some((c) => c.address === OLD_DB && c.action === 'delete');
  const sgDetail =
    s.order === 'cbd'
      ? L(' The security group shows `+/-`: create the replacement first, then destroy the old one.', ' Security group hiện `+/-`: tạo bản thay thế trước, rồi mới xoá bản cũ.')
      : L(' The new `description` is ForceNew, so the security group shows `-/+`: destroy it first, then create it.', ' `description` mới là ForceNew, nên security group hiện `-/+`: xoá trước, rồi mới tạo.');
  const guard =
    s.preventDestroy && orphan
      ? L(` \`prevent_destroy\` does not stop this: it sits on \`${NEW_DB}\`, and the address being destroyed, \`${OLD_DB}\`, no longer has a resource block to carry it.`, ` \`prevent_destroy\` không ngăn được việc này: nó nằm trên \`${NEW_DB}\`, còn địa chỉ bị xoá, \`${OLD_DB}\`, không còn resource block nào để mang nó.`)
      : L('', '');
  t.local('you', {
    duration: 900,
    status: orphan ? 'error' : 'info',
    title: same(summaryLine(p)),
    detail: { en: `${MOVE_DETAIL[s.move].en}${sgChange?.action === 'replace' ? sgDetail.en : ''}${guard.en}`, vi: `${MOVE_DETAIL[s.move].vi}${sgChange?.action === 'replace' ? sgDetail.vi : ''}${guard.vi}` },
    state: [terminalPanel('you', 'terraform plan -out=tfplan', renderPlan(p))],
  });

  t.phase(same('terraform apply tfplan'));
  const result = apply(p, cloud);
  const firstError = result.errors[0]?.[0] ?? '';
  const db = cloud.objects.find((o) => o.type === 'aws_db_instance' && o.attrs.identifier === 'orders');
  const dbKept = db?.id === original;
  t.hop('you', 'aws', {
    duration: 2400,
    status: result.ok && dbKept ? 'success' : 'error',
    title: result.ok ? same(result.log[result.log.length - 1] ?? '') : L('Apply failed', 'Apply thất bại'),
    detail: result.ok
      ? dbKept
        ? L('Every operation succeeded, in the order the plan allowed.', 'Mọi thao tác đều thành công, theo đúng thứ tự plan cho phép.')
        : L(
            `Green, and a disaster. Terraform destroyed ${original} (\`skip_final_snapshot = true\`, so no snapshot either), waited for RDS to finish, and then created a new, empty instance with the same identifier. Every order is gone, and nothing in the output looks like an error.`,
            `Xanh, và là một thảm hoạ. Terraform đã xoá ${original} (\`skip_final_snapshot = true\`, nên cũng không có snapshot), chờ RDS xoá xong, rồi tạo một instance mới trống trơn cùng identifier. Mọi đơn hàng đều mất, và không có gì trong output trông giống một lỗi.`,
          )
      : firstError.includes('DBInstanceNotFound')
        ? L(`The old address destroyed ${original} first, then the imported address tried to modify the same, now deleted, instance.`, `Địa chỉ cũ đã xoá ${original} trước, rồi địa chỉ vừa import cố sửa đúng instance đó, giờ đã bị xoá.`)
        : firstError.includes('DependencyViolation')
        ? L('Destroy-before-create deletes the old security group first, but the database is still attached to it. EC2 answers `DependencyViolation`; the provider retries until its 15-minute delete timeout runs out.', 'Xoá-trước-tạo-sau sẽ xoá security group cũ trước, nhưng database vẫn đang gắn với nó. EC2 trả lời `DependencyViolation`; provider thử lại cho tới khi hết thời gian chờ xoá 15 phút.')
        : firstError.includes('InvalidGroup.Duplicate')
          ? L('Create-before-destroy now makes the new security group while the old one exists, and both are called `orders-db` in the same VPC. Names must be unique: use `name_prefix` so the provider generates a fresh name.', 'Tạo-trước-xoá-sau giờ tạo security group mới trong khi cái cũ vẫn còn, mà cả hai cùng tên `orders-db` trong cùng VPC. Tên phải là duy nhất: hãy dùng `name_prefix` để provider sinh ra một tên mới.')
          : firstError.includes('DBInstanceAlreadyExists')
            ? L('RDS still has an instance called orders, so it refuses to create a second one with the same identifier.', 'RDS vẫn còn một instance tên orders, nên nó từ chối tạo instance thứ hai cùng identifier.')
            : L('Terraform reported errors; see the log.', 'Terraform báo lỗi; xem log.'),
    state: [terminalPanel('you', 'terraform apply tfplan', result.log)],
  });
  t.hop('you', 'backend', {
    duration: 200,
    title: L(`Write state (serial ${result.state.serial})`, `Ghi state (serial ${result.state.serial})`),
    detail: L('Terraform writes state even when an apply fails part-way, so whatever did happen is recorded.', 'Terraform vẫn ghi state kể cả khi apply hỏng giữa chừng, để những gì đã thực sự xảy ra được ghi lại.'),
    state: [terminalPanel('you', 'terraform state list', stateList(result.state))],
  });

  t.phase(L('Afterwards', 'Sau đó'));
  const sgOfDb = db && Array.isArray(db.attrs.vpc_security_group_ids) ? findObject(cloud, 'aws_security_group', db.attrs.vpc_security_group_ids[0] ?? '') : undefined;
  const sgUpdated = sgOfDb?.attrs.description === NEW_DESCRIPTION;
  t.hop('aws', 'db', {
    duration: 300,
    status: dbKept ? 'success' : 'error',
    title: same('aws rds describe-db-instances --db-instance-identifier orders'),
    detail: dbKept
      ? L(`Still ${original}: the same instance, the same data, now managed at \`${NEW_DB}\`.`, `Vẫn là ${original}: cùng instance, cùng dữ liệu, giờ được quản lý tại \`${NEW_DB}\`.`)
      : db
        ? L(`There is an instance called orders, but it is ${db.id}, created empty by this apply. The original ${original}, and every order in it, is gone.`, `Có một instance tên orders, nhưng đó là ${db.id}, do lần apply này tạo ra, trống trơn. Instance gốc ${original}, cùng mọi đơn hàng trong đó, đã mất.`)
        : L(`${original} was deleted and nothing replaced it. Every order in it is gone.`, `${original} đã bị xoá và không có gì thay thế. Mọi đơn hàng trong đó đều mất.`),
    state: [terminalPanel('aws', "aws rds describe-db-instances --db-instance-identifier orders --query 'DBInstances[].[DbiResourceId,DBInstanceStatus,VpcSecurityGroups[0].VpcSecurityGroupId]' --output text", describeDb(cloud))],
  });

  const again = plan(config, result.state, cloud);
  const clean = !hasChanges(again) && again.errors.length === 0 && again.drift.length === 0;
  t.local('you', {
    duration: 600,
    status: clean ? 'success' : 'error',
    title: same('terraform plan'),
    detail: clean
      ? L('State, configuration and AWS agree. The `moved` block can stay in the code as a record for anyone still on an older state.', 'State, cấu hình và AWS khớp nhau. Khối `moved` có thể giữ lại trong code làm dấu vết cho ai còn dùng state cũ.')
      : L('State, configuration and AWS still disagree, so the next plan wants to change something again.', 'State, cấu hình và AWS vẫn lệch nhau, nên lần plan tiếp theo lại muốn thay đổi gì đó.'),
    state: [terminalPanel('you', 'terraform plan', renderPlan(again))],
  });

  const facts = { dbKept, applyOk: result.ok, sgUpdated, clean, plan: summaryLine(p) };
  const checks = refactorChecks(facts);
  const ok = checks.every((check) => check.passed);
  return t.build(
    {
      ok,
      code: ok ? 'refactored' : 'not-yet',
      summary: {
        en: checks.map((check) => `${check.label.en}: ${check.passed ? 'yes' : 'no'}`).join(' · '),
        vi: checks.map((check) => `${check.label.vi}: ${check.passed ? 'có' : 'không'}`).join(' · '),
      },
    },
    facts,
  );
}

function refactorChecks(facts: Record<string, string | number | boolean>): LabCheckResult[] {
  return [
    { id: 'db-kept', label: L('The `orders` database is the same instance afterwards, never destroyed', 'Database `orders` sau đó vẫn là đúng instance cũ, chưa từng bị xoá'), passed: facts.dbKept === true, detail: L(`The first plan said: ${String(facts.plan)}`, `Lần plan đầu tiên ghi: ${String(facts.plan)}`) },
    { id: 'apply-ok', label: L('`terraform apply` ends with `Apply complete!`', '`terraform apply` kết thúc bằng `Apply complete!`'), passed: facts.applyOk === true },
    { id: 'sg-updated', label: L('The database uses a security group with the new description', 'Database dùng security group có mô tả mới'), passed: facts.sgUpdated === true },
    { id: 'clean-plan', label: L('A second `terraform plan` prints `No changes.`', 'Lần `terraform plan` thứ hai in ra `No changes.`'), passed: facts.clean === true },
  ];
}

export const refactorIntoModuleLab: LabDefinition = {
  driver: 'frontend-simulation',
  goal: L(
    'The database moves to `module.database` without being destroyed or recreated, its security group gets the new description, `terraform apply` succeeds, and the next plan says `No changes.`',
    'Database chuyển sang `module.database` mà không bị xoá hay tạo lại, security group của nó có mô tả mới, `terraform apply` thành công, và lần plan tiếp theo báo `No changes.`',
  ),
  brief: L(
    'Production has `aws_security_group.db` and `aws_db_instance.orders`, a Postgres instance holding every order. A pull request moves the database block into `modules/postgres` (called as `module "database"`, so the new address is `module.database.aws_db_instance.this`) and changes the security group description from "orders db" to something useful. Decide how state follows the move, whether the module sets `prevent_destroy`, and how the security group is replaced. The lab runs `terraform plan`, applies it, waits for RDS and plans again.',
    'Production có `aws_security_group.db` và `aws_db_instance.orders`, một instance Postgres chứa mọi đơn hàng. Một pull request chuyển khối database vào `modules/postgres` (gọi qua `module "database"`, nên địa chỉ mới là `module.database.aws_db_instance.this`) và đổi mô tả của security group từ "orders db" thành một câu có ích. Hãy quyết định cách state đi theo việc di chuyển, module có đặt `prevent_destroy` hay không, và security group được thay thế thế nào. Bài lab chạy `terraform plan`, apply nó, chờ RDS rồi plan lại.',
  ),
  params: [
    {
      id: 'move',
      kind: 'select',
      label: L('How state follows the database', 'State đi theo database như thế nào'),
      help: L('The resource block moved; the state entry did not.', 'Resource block đã chuyển đi; mục trong state thì chưa.'),
      options: [
        { value: 'none', label: L('(nothing: just move the code)', '(không làm gì: chỉ chuyển code)') },
        { value: 'state-rm', label: same(`terraform state rm ${OLD_DB}`) },
        { value: 'import', label: same(`import { to = ${NEW_DB}, id = "orders" }`) },
        { value: 'moved', label: same(`moved { from = ${OLD_DB}, to = ${NEW_DB} }`) },
      ],
      default: 'none',
    },
    {
      id: 'preventDestroy',
      kind: 'toggle',
      label: L('`prevent_destroy = true` on the database in the module', '`prevent_destroy = true` cho database trong module'),
      default: true,
    },
    {
      id: 'order',
      kind: 'select',
      label: L('Security group: replacement order', 'Security group: thứ tự thay thế'),
      options: [
        { value: 'default', label: L('(default: destroy, then create)', '(mặc định: xoá rồi tạo)') },
        { value: 'cbd', label: same('lifecycle { create_before_destroy = true }') },
      ],
      default: 'default',
    },
    {
      id: 'naming',
      kind: 'select',
      label: L('Security group: name', 'Security group: tên'),
      options: [
        { value: 'name', label: same('name = "orders-db"') },
        { value: 'name_prefix', label: same('name_prefix = "orders-db-"') },
      ],
      default: 'name',
    },
  ],
  simulate: (config) => refactorLab(refactorSettings(config)),
  evaluate: (trace) => refactorChecks(trace.facts ?? {}),
};
