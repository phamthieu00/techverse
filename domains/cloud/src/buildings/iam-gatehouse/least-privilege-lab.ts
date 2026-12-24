import { L, same, type LocalizedText } from '@techverse/i18n';
import type { LabCheckResult, LabDefinition, LabTableRow, Trace } from '@techverse/lab-engine';
import { joinText, say } from '../../text';
import { ACCOUNT, call, finish, iamStage, REGION, type Caller, type Decision, type Policy, type Statement } from './policy';

/**
 * Lab: write the identity policy of the orders-app role so that it can do its
 * three jobs and nothing else. Seven signed requests are evaluated against
 * the learner's statements.
 */

const QUEUE_ARN = `arn:aws:sqs:${REGION}:${ACCOUNT}:invoice-events`;

const CALLER: Caller = {
  roleArn: `arn:aws:iam::${ACCOUNT}:role/orders-app`,
  sessionArn: `arn:aws:sts::${ACCOUNT}:assumed-role/orders-app/7f3c9a1e5b2d4086`,
  tags: { team: 'orders' },
};

interface Probe {
  id: string;
  service: 's3' | 'sqs';
  action: string;
  resource: string;
  want: 'allow' | 'deny';
  label: LocalizedText;
}

const PROBES: Probe[] = [
  { id: 'read-invoice', service: 's3', action: 's3:GetObject', resource: 'arn:aws:s3:::techverse-invoices/2026/inv-1042.pdf', want: 'allow', label: L('Reads an invoice (s3:GetObject)', 'Đọc một hoá đơn (s3:GetObject)') },
  { id: 'write-invoice', service: 's3', action: 's3:PutObject', resource: 'arn:aws:s3:::techverse-invoices/2026/inv-1043.pdf', want: 'allow', label: L('Writes a new invoice (s3:PutObject)', 'Ghi một hoá đơn mới (s3:PutObject)') },
  { id: 'send-event', service: 'sqs', action: 'sqs:SendMessage', resource: QUEUE_ARN, want: 'allow', label: L('Publishes an invoice event (sqs:SendMessage)', 'Phát một sự kiện hoá đơn (sqs:SendMessage)') },
  { id: 'delete-invoice', service: 's3', action: 's3:DeleteObject', resource: 'arn:aws:s3:::techverse-invoices/2026/inv-1042.pdf', want: 'deny', label: L('Cannot delete invoices', 'Không xoá được hoá đơn') },
  { id: 'read-payroll', service: 's3', action: 's3:GetObject', resource: 'arn:aws:s3:::techverse-payroll/2026-12.csv', want: 'deny', label: L('Cannot read the payroll bucket', 'Không đọc được bucket payroll') },
  { id: 'change-bucket-policy', service: 's3', action: 's3:PutBucketPolicy', resource: 'arn:aws:s3:::techverse-invoices', want: 'deny', label: L('Cannot rewrite the invoices bucket policy', 'Không sửa được bucket policy của bucket invoices') },
  { id: 'purge-queue', service: 'sqs', action: 'sqs:PurgeQueue', resource: QUEUE_ARN, want: 'deny', label: L('Cannot purge the event queue', 'Không xoá sạch được hàng đợi sự kiện') },
];

const DEFAULT_STATEMENTS: LabTableRow[] = [
  { effect: 'Allow', actions: 's3:*', resources: '*' },
  { effect: 'Allow', actions: 'sqs:*', resources: QUEUE_ARN },
];

const ACTION_PATTERN = /^(\*|[a-z0-9-]+:[A-Za-z0-9*?]+)$/i;
const split = (text: string) => text.split(/[\s,]+/).map((part) => part.trim()).filter((part) => part !== '');

function readStatements(rows: LabTableRow[], problems: LocalizedText[]): Statement[] {
  const statements: Statement[] = [];
  rows.forEach((row, index) => {
    const n = index + 1;
    const actions = split(row.actions ?? '');
    const resources = split(row.resources ?? '');
    const badAction = actions.find((action) => !ACTION_PATTERN.test(action));
    const badResource = resources.find((resource) => resource !== '*' && !resource.startsWith('arn:'));
    if (actions.length === 0 || resources.length === 0) problems.push(say('Statement {n}: needs at least one action and one resource.', 'Statement {n}: cần ít nhất một action và một resource.', { n }));
    else if (badAction) problems.push(say('Statement {n}: "{action}" is not an action such as s3:GetObject.', 'Statement {n}: "{action}" không phải là một action dạng s3:GetObject.', { n, action: badAction }));
    else if (badResource) problems.push(say('Statement {n}: "{resource}" is not an ARN or "*".', 'Statement {n}: "{resource}" không phải là ARN hoặc "*".', { n, resource: badResource }));
    else statements.push({ sid: `Statement${n}`, effect: row.effect === 'Deny' ? 'Deny' : 'Allow', actions, resources });
  });
  return statements;
}

const VERDICT: Record<Decision, LocalizedText> = {
  allow: L('allowed', 'được phép'),
  'explicit-deny': L('explicitly denied', 'bị explicit deny'),
  'implicit-deny': L('implicitly denied', 'bị implicit deny'),
};

export const leastPrivilegeLab: LabDefinition = {
  driver: 'frontend-simulation',
  goal: L(
    'Give orders-app exactly what it needs: read and write invoices, publish invoice events, and nothing more.',
    'Cấp cho orders-app đúng những gì nó cần: đọc và ghi hoá đơn, phát sự kiện hoá đơn, và không hơn.',
  ),
  brief: L(
    `The orders service runs as the IAM role **orders-app**. Its identity policy was written in a hurry: \`s3:*\` on \`*\`. Rewrite it. Objects in a bucket have ARNs such as \`arn:aws:s3:::techverse-invoices/2026/inv-1042.pdf\`; the bucket itself is \`arn:aws:s3:::techverse-invoices\`. Actions are case-insensitive and may use \`*\` and \`?\`; resources are case-sensitive. Separate several actions or resources with commas. Anything you do not allow is denied by default, and a Deny statement beats any Allow. Each run signs seven requests as the role and shows how AWS judges each one.`,
    `Dịch vụ orders chạy dưới IAM role **orders-app**. Identity policy của nó được viết vội: \`s3:*\` trên \`*\`. Hãy viết lại. Object trong bucket có ARN dạng \`arn:aws:s3:::techverse-invoices/2026/inv-1042.pdf\`; bản thân bucket là \`arn:aws:s3:::techverse-invoices\`. Action không phân biệt hoa thường và có thể dùng \`*\` và \`?\`; resource thì phân biệt hoa thường. Ngăn cách nhiều action hoặc resource bằng dấu phẩy. Thứ gì bạn không cho phép thì mặc định bị từ chối, và một statement Deny thắng mọi Allow. Mỗi lần chạy ký bảy yêu cầu dưới danh nghĩa role này và cho thấy AWS phán xét từng yêu cầu ra sao.`,
  ),
  params: [
    {
      id: 'statements',
      kind: 'table',
      label: L('orders-app identity policy: statements', 'Identity policy của orders-app: các statement'),
      columns: [
        { id: 'effect', label: L('Effect', 'Effect'), options: [{ value: 'Allow', label: L('Allow', 'Allow') }, { value: 'Deny', label: L('Deny', 'Deny') }] },
        { id: 'actions', label: L('Action', 'Action'), placeholder: 's3:GetObject' },
        { id: 'resources', label: L('Resource', 'Resource'), placeholder: 'arn:aws:s3:::bucket/*' },
      ],
      maxRows: 6,
      default: DEFAULT_STATEMENTS,
    },
  ],
  simulate(config): Trace {
    const problems: LocalizedText[] = [];
    const statements = readStatements(Array.isArray(config.statements) ? config.statements : [], problems);
    const policies: Policy[] = [{ id: 'orders-app', name: 'orders-app (identity)', kind: 'identity', statements }];
    const stage = iamStage({
      id: 'cloud-iam-least-privilege',
      title: L('Least privilege for orders-app', 'Quyền tối thiểu cho orders-app'),
      caller: { node: 'orders', label: L('orders-app task', 'Task orders-app'), caption: CALLER.roleArn },
      services: [
        { node: 's3', kind: 'storage', label: L('Amazon S3', 'Amazon S3'), endpoint: `s3.${REGION}.amazonaws.com` },
        { node: 'sqs', kind: 'queue', label: L('Amazon SQS', 'Amazon SQS'), endpoint: `sqs.${REGION}.amazonaws.com` },
      ],
    });
    if (problems.length > 0) {
      stage.t.local('iam', { status: 'error', title: L('Statements skipped', 'Statement bị bỏ qua'), detail: joinText([...problems, L('IAM would reject the whole policy; here only these statements are left out.', 'IAM sẽ từ chối cả policy; ở đây chỉ những statement này bị bỏ ra.')]) });
    }
    const facts: Record<string, string | number | boolean> = { skipped: problems.length, statements: statements.length };
    for (const probe of PROBES) {
      stage.t.phase(same(`${probe.action} ${probe.resource.replace(/^arn:aws:[a-z]+:[^:]*:[^:]*:/, '')}`));
      const result = call(stage, policies, CALLER, probe.service, { action: probe.action, resource: probe.resource }, probe.id);
      facts[probe.id] = result.evaluation.decision;
    }
    stage.t.phase(undefined);
    const good = PROBES.filter((probe) => (facts[probe.id] === 'allow') === (probe.want === 'allow')).length;
    return finish(
      stage,
      {
        ok: good === PROBES.length,
        code: good === PROBES.length ? 'least-privilege' : 'not-yet',
        summary: say('{good} of {total} requests are judged as intended.', '{good} trên {total} yêu cầu được phán xét đúng như mong muốn.', { good, total: PROBES.length }),
      },
      facts,
    );
  },
  evaluate(trace): LabCheckResult[] {
    const facts = trace.facts ?? {};
    return PROBES.map((probe) => {
      const decision = facts[probe.id] as Decision | undefined;
      return {
        id: probe.id,
        label: probe.label,
        passed: decision !== undefined && (decision === 'allow') === (probe.want === 'allow'),
        ...(decision ? { detail: VERDICT[decision] } : {}),
      };
    });
  },
};
