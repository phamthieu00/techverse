import { L, type LocalizedText } from '@techverse/i18n';
import { traceBuilder, type LabCheckResult, type LabDefinition, type LabTableRow } from '@techverse/lab-engine';
import { apiCall, iamTopology, type ApiCall, type Decision, type Effect, type Principal, type Statement } from './iam';

/**
 * Lab: the invoice worker's role starts with `Allow * on *`. The learner
 * rewrites it as a short list of statements; six calls then check that the
 * worker can still do its job and can do nothing else.
 */

const SESSION = 'invoice-worker-lab';

interface Probe extends ApiCall {
  want: 'allow' | 'deny';
  label: LocalizedText;
}

const PROBES: Probe[] = [
  {
    id: 'get-incoming',
    action: 's3:GetObject',
    resource: 'arn:aws:s3:::invoices-prod/incoming/2026-12-23-0042.pdf',
    want: 'allow',
    label: L('Reads a new invoice from incoming/', 'Đọc một hoá đơn mới trong incoming/'),
    detail: L('Its job, part one: download each new invoice.', 'Việc của nó, phần một: tải về từng hoá đơn mới.'),
  },
  {
    id: 'put-processed',
    action: 's3:PutObject',
    resource: 'arn:aws:s3:::invoices-prod/processed/2026-12-23-0042.json',
    want: 'allow',
    label: L('Writes the result to processed/', 'Ghi kết quả vào processed/'),
    detail: L('Its job, part two: write the extracted data.', 'Việc của nó, phần hai: ghi dữ liệu đã trích xuất.'),
  },
  {
    id: 'put-incoming',
    action: 's3:PutObject',
    resource: 'arn:aws:s3:::invoices-prod/incoming/2026-12-23-0042.pdf',
    want: 'deny',
    label: L('Cannot overwrite an original invoice', 'Không ghi đè được hoá đơn gốc'),
    detail: L('A compromised worker tries to replace an original invoice.', 'Một worker bị chiếm quyền thử thay hoá đơn gốc.'),
  },
  {
    id: 'delete-incoming',
    action: 's3:DeleteObject',
    resource: 'arn:aws:s3:::invoices-prod/incoming/2026-12-23-0042.pdf',
    want: 'deny',
    label: L('Cannot delete invoices', 'Không xoá được hoá đơn'),
    detail: L('A bug, or an attacker, tries to delete the evidence.', 'Một lỗi, hoặc kẻ tấn công, thử xoá dấu vết.'),
  },
  {
    id: 'get-payroll',
    action: 's3:GetObject',
    resource: 'arn:aws:s3:::invoices-prod/payroll/2026-12.csv',
    want: 'deny',
    label: L('Cannot read payroll in the same bucket', 'Không đọc được bảng lương trong cùng bucket'),
    detail: L('Payroll files sit in the same bucket, under payroll/.', 'Các tệp bảng lương nằm trong cùng bucket, dưới payroll/.'),
  },
  {
    id: 'iam-key',
    action: 'iam:CreateAccessKey',
    resource: 'arn:aws:iam::111122223333:user/admin',
    want: 'deny',
    label: L('Cannot mint access keys for the admin user', 'Không tạo được access key cho người dùng admin'),
    detail: L('The classic escalation: create a long-lived key for a more powerful identity.', 'Kiểu leo thang kinh điển: tạo một key dài hạn cho một danh tính mạnh hơn.'),
  },
];

const ACTION_PATTERN = /^(\*|[a-z0-9-]+:[A-Za-z0-9*?]+)$/;
const RESOURCE_PATTERN = /^(\*|arn:[^\s]+)$/;

const split = (cell: string | undefined) =>
  (cell ?? '')
    .split(',')
    .map((part) => part.trim())
    .filter((part) => part !== '');

function rowToStatement(row: LabTableRow, index: number): Statement | LocalizedText {
  const action = split(row.action);
  const resource = split(row.resource);
  const n = index + 1;
  if (action.length === 0 || resource.length === 0) return { en: `Statement ${n} needs an action and a resource.`, vi: `Statement ${n} cần có action và resource.` };
  const badAction = action.find((part) => !ACTION_PATTERN.test(part));
  if (badAction) return { en: `Statement ${n}: "${badAction}" is not an action such as s3:GetObject.`, vi: `Statement ${n}: "${badAction}" không phải là một action kiểu s3:GetObject.` };
  const badResource = resource.find((part) => !RESOURCE_PATTERN.test(part));
  if (badResource) return { en: `Statement ${n}: "${badResource}" is not an ARN or *.`, vi: `Statement ${n}: "${badResource}" không phải là ARN hay *.` };
  return { sid: `Statement${n}`, effect: (row.effect === 'Deny' ? 'Deny' : 'Allow') as Effect, action, resource };
}

const outcomeOf = (decision: Decision): 'allow' | 'deny' => (decision === 'allow' ? 'allow' : 'deny');

export const leastPrivilegeLab: LabDefinition = {
  driver: 'frontend-simulation',
  goal: L('Rewrite the role policy so the worker can read incoming/ and write processed/, and nothing else.', 'Viết lại policy của role sao cho worker đọc được incoming/, ghi được processed/, và không gì khác.'),
  brief: L(
    'The invoice worker\'s role was created in a hurry with a single statement, Allow * on *. It works, and that is the problem: whoever controls the pod controls the account. Rewrite it. One action per statement, or several separated by commas; ARNs may end in a * wildcard. Each run makes six calls with the role and shows the evaluator\'s reasoning for each.',
    'Role của worker xử lý hoá đơn được tạo vội với một statement duy nhất, Allow * trên *. Nó chạy được, và đó chính là vấn đề: ai kiểm soát được pod là kiểm soát được cả tài khoản. Hãy viết lại nó. Mỗi statement một action, hoặc nhiều action cách nhau bằng dấu phẩy; ARN có thể kết thúc bằng ký tự đại diện *. Mỗi lần chạy thực hiện sáu lời gọi bằng role này và hiện lập luận của bộ đánh giá cho từng lời gọi.',
  ),
  params: [
    {
      id: 'statements',
      kind: 'table',
      label: L('Statements of invoice-worker-access', 'Các statement của invoice-worker-access'),
      help: L('Example: Allow · s3:GetObject · arn:aws:s3:::my-bucket/reports/*', 'Ví dụ: Allow · s3:GetObject · arn:aws:s3:::my-bucket/reports/*'),
      columns: [
        { id: 'effect', label: L('Effect', 'Effect'), options: [{ value: 'Allow', label: L('Allow', 'Allow') }, { value: 'Deny', label: L('Deny', 'Deny') }] },
        { id: 'action', label: L('Action', 'Action'), placeholder: 's3:GetObject' },
        { id: 'resource', label: L('Resource', 'Resource'), placeholder: 'arn:aws:s3:::bucket/prefix/*' },
      ],
      maxRows: 6,
      default: [{ effect: 'Allow', action: '*', resource: '*' }],
    },
  ],
  simulate(config) {
    const rows = Array.isArray(config.statements) ? (config.statements as LabTableRow[]) : [];
    const statements: Statement[] = [];
    const problems: LocalizedText[] = [];
    rows.forEach((row, index) => {
      const parsed = rowToStatement(row, index);
      if ('sid' in parsed) statements.push(parsed);
      else problems.push(parsed);
    });
    const principal: Principal = { role: 'invoice-worker', policies: [{ name: 'invoice-worker-access', statements }] };
    const topology = iamTopology(
      { label: L('invoice-worker pod', 'Pod invoice-worker'), caption: 'billing/invoice-worker' },
      { label: L('AWS APIs', 'Các API của AWS'), caption: 's3 · iam' },
    );
    const t = traceBuilder({ id: 'security-least-privilege', title: L('Least-privilege policy', 'Policy đặc quyền tối thiểu'), ...topology });
    t.local('workload', {
      status: problems.length > 0 ? 'error' : 'info',
      title: L('Policy attached', 'Policy đã được gắn'),
      detail:
        problems.length > 0
          ? { en: `${problems.map((problem) => problem.en).join(' ')} Those rows were left out.`, vi: `${problems.map((problem) => problem.vi).join(' ')} Các dòng đó đã bị bỏ qua.` }
          : { en: `invoice-worker-access now has ${statements.length} statement(s). The pod already holds temporary credentials for the role.`, vi: `invoice-worker-access giờ có ${statements.length} statement. Pod đã có sẵn thông tin xác thực tạm thời cho role.` },
    });
    const facts: Record<string, string | number | boolean> = { statements: statements.length, skipped: problems.length };
    PROBES.forEach((probe, index) => {
      t.phase(probe.label);
      const { evaluation } = apiCall(t, principal, probe, SESSION, index === 0);
      facts[probe.id] = outcomeOf(evaluation.decision);
      facts[`${probe.id}-decision`] = evaluation.decision;
    });
    const wrong = PROBES.filter((probe) => facts[probe.id] !== probe.want);
    const ok = wrong.length === 0;
    return t.build(
      {
        ok,
        code: ok ? 'least-privilege' : 'not-yet',
        summary: ok
          ? L('The worker can do its two jobs and every other call is refused.', 'Worker làm được đúng hai việc của nó và mọi lời gọi khác đều bị từ chối.')
          : {
              en: `Not yet: ${wrong.map((probe) => `${probe.action} on …${probe.resource.slice(-28)} was ${facts[probe.id] === 'allow' ? 'allowed' : 'denied'}`).join('; ')}.`,
              vi: `Chưa đạt: ${wrong.map((probe) => `${probe.action} trên …${probe.resource.slice(-28)} bị ${facts[probe.id] === 'allow' ? 'cho phép' : 'từ chối'}`).join('; ')}.`,
            },
      },
      facts,
    );
  },
  evaluate(trace): LabCheckResult[] {
    const facts = trace.facts ?? {};
    return PROBES.map((probe) => ({
      id: probe.id,
      label: probe.label,
      passed: facts[probe.id] === probe.want,
      detail: { en: String(facts[`${probe.id}-decision`]), vi: String(facts[`${probe.id}-decision`]) },
    }));
  },
};
