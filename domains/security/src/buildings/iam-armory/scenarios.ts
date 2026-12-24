import { L, type LocalizedText } from '@techverse/i18n';
import { traceBuilder, type Trace } from '@techverse/lab-engine';
import { apiCall, iamTopology, workloadIdentity, type ApiCall, type Decision, type Principal } from './iam';

/**
 * The invoice worker from the lesson: a pod in the billing namespace that
 * assumes the role invoice-worker. Three calls show the three possible
 * outcomes of policy evaluation.
 */

export const INVOICE_WORKER: Principal = {
  role: 'invoice-worker',
  policies: [
    {
      name: 'invoice-worker-access',
      statements: [
        { sid: 'ReadIncoming', effect: 'Allow', action: ['s3:GetObject'], resource: ['arn:aws:s3:::invoices-prod/incoming/*'] },
        { sid: 'WriteProcessed', effect: 'Allow', action: ['s3:PutObject'], resource: ['arn:aws:s3:::invoices-prod/processed/*'] },
      ],
    },
    {
      name: 'team-data-read',
      statements: [{ sid: 'ReadBucket', effect: 'Allow', action: ['s3:Get*'], resource: ['arn:aws:s3:::invoices-prod/*'] }],
    },
    {
      name: 'org-guardrails',
      statements: [{ sid: 'DenyPayroll', effect: 'Deny', action: ['s3:*'], resource: ['arn:aws:s3:::invoices-prod/payroll/*'] }],
    },
  ],
};

const SESSION = 'invoice-worker-7d9f';

const CALLS: Record<'allowed' | 'implicit' | 'explicit', ApiCall & { title: LocalizedText; summary: LocalizedText; expect: Decision }> = {
  allowed: {
    id: 'read-incoming',
    action: 's3:GetObject',
    resource: 'arn:aws:s3:::invoices-prod/incoming/2026-12-23-0042.pdf',
    detail: L('The worker downloads a new invoice to process it.', 'Worker tải về một hoá đơn mới để xử lý.'),
    title: L('Allow: reading an incoming invoice', 'Allow: đọc một hoá đơn mới đến'),
    summary: L('Two statements allow the read (ReadIncoming and the broader ReadBucket) and nothing denies it, so the object comes back with 200.', 'Hai statement cho phép việc đọc (ReadIncoming và ReadBucket rộng hơn) và không gì từ chối, nên object được trả về với 200.'),
    expect: 'allow',
  },
  implicit: {
    id: 'delete-incoming',
    action: 's3:DeleteObject',
    resource: 'arn:aws:s3:::invoices-prod/incoming/2026-12-23-0042.pdf',
    detail: L('A bug makes the worker try to delete the invoice it just read.', 'Một lỗi khiến worker thử xoá hoá đơn nó vừa đọc.'),
    title: L('Implicit deny: deleting the invoice', 'Implicit deny: xoá hoá đơn'),
    summary: L('No statement mentions s3:DeleteObject, so nothing allows it: implicit deny, 403. Nobody had to foresee this call for it to be refused.', 'Không statement nào nhắc tới s3:DeleteObject, nên không gì cho phép nó: implicit deny, 403. Không ai phải lường trước lời gọi này thì nó mới bị từ chối.'),
    expect: 'implicit-deny',
  },
  explicit: {
    id: 'read-payroll',
    action: 's3:GetObject',
    resource: 'arn:aws:s3:::invoices-prod/payroll/2026-12.csv',
    detail: L('The worker asks for a payroll file in the same bucket.', 'Worker xin một tệp bảng lương trong cùng bucket.'),
    title: L('Explicit deny: reading payroll', 'Explicit deny: đọc bảng lương'),
    summary: L('ReadBucket allows s3:Get* on the whole bucket, but the guardrail DenyPayroll matches too, and an explicit Deny always wins: 403.', 'ReadBucket cho phép s3:Get* trên cả bucket, nhưng hàng rào DenyPayroll cũng khớp, và Deny tường minh luôn thắng: 403.'),
    expect: 'explicit-deny',
  },
};

export function evaluationScenario(kind: keyof typeof CALLS): Trace {
  const call = CALLS[kind];
  const topology = iamTopology(
    { label: L('invoice-worker pod', 'Pod invoice-worker'), caption: 'billing/invoice-worker' },
    { label: L('S3 bucket', 'Bucket S3'), caption: 'invoices-prod' },
  );
  const t = traceBuilder({ id: `security-iam-evaluation-${kind}`, title: call.title, ...topology });
  workloadIdentity(t, INVOICE_WORKER, 'billing', 'invoice-worker', SESSION);
  t.phase(L('Policy evaluation', 'Đánh giá policy'));
  const { evaluation, status } = apiCall(t, INVOICE_WORKER, call, SESSION, true);
  return t.build({ ok: evaluation.decision === call.expect, code: evaluation.decision, summary: call.summary }, { decision: evaluation.decision, status });
}
