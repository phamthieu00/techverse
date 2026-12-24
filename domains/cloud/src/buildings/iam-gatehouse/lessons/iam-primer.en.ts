import type { Lesson } from '@techverse/domain-contracts';

export const lesson: Lesson = {
  blocks: [
    { type: 'heading', text: 'Every call is signed, every call is judged' },
    {
      type: 'p',
      text: 'Everything in the cloud is an API call: starting a server, reading a file, deleting a database. Each call is signed with a key that belongs to a **principal**, and before the service does anything, IAM (Identity and Access Management) decides whether that principal may perform that **action** on that **resource**. There is no "inside" that is trusted by default: a request from your own server is judged exactly like one from your laptop.',
    },
    {
      type: 'terms',
      items: [
        { term: 'Account', definition: 'The container for resources and the boundary of billing and isolation. Most organisations run many accounts, for example one per environment.' },
        { term: 'Principal', definition: 'Who is calling: an IAM user, a role session, or an AWS service acting for you.' },
        { term: 'IAM role', definition: 'An identity with permissions but no password or long-lived key. Someone or something assumes it and receives temporary credentials.' },
        { term: 'Policy', definition: 'A JSON document of statements, each with an Effect (Allow or Deny), Actions, Resources and optional Conditions.' },
        { term: 'ARN', definition: 'Amazon Resource Name, the globally unique name of a resource, such as `arn:aws:s3:::techverse-reports/exports/2026-12.csv`.' },
        { term: 'STS', definition: 'Security Token Service: exchanges a role assumption for an access key, a secret and a session token that expire, typically within an hour.' },
      ],
    },
    { type: 'heading', text: 'How a policy reads' },
    {
      type: 'code',
      title: 'An identity policy for an application that reads and writes invoices',
      code: [
        '{',
        '  "Version": "2012-10-17",',
        '  "Statement": [',
        '    {',
        '      "Sid": "Invoices",',
        '      "Effect": "Allow",',
        '      "Action": ["s3:GetObject", "s3:PutObject"],',
        '      "Resource": "arn:aws:s3:::techverse-invoices/*"',
        '    }',
        '  ]',
        '}',
      ].join('\n'),
    },
    {
      type: 'p',
      text: 'Actions are `service:Operation` and are case-insensitive; resources are ARNs and are case-sensitive. Both accept `*` and `?` wildcards. Watch the difference between a bucket, `arn:aws:s3:::techverse-invoices`, and the objects inside it, `arn:aws:s3:::techverse-invoices/*`: some actions, such as `s3:ListBucket` or `s3:PutBucketPolicy`, act on the bucket, while `s3:GetObject` acts on objects. A **Condition** narrows a statement further, for example to requests made over TLS or by principals carrying a certain tag.',
    },
    { type: 'heading', text: 'The evaluation logic' },
    {
      type: 'list',
      ordered: true,
      items: [
        'Every request starts as denied. This is the **implicit deny**.',
        'All applicable policies are gathered: identity policies of the caller, the resource\'s own policy, and any guardrails such as service control policies and permissions boundaries.',
        'If any applicable statement says **Deny**, the answer is deny. Nothing can override an explicit deny.',
        'Guardrails must allow the action too: a service control policy or a permissions boundary that does not mention it leaves it implicitly denied.',
        'Otherwise, if an identity policy or the resource policy says **Allow**, the request is allowed. If nothing does, the implicit deny stands.',
      ],
    },
    {
      type: 'stack',
      title: 'Where policies come from, from the outside in',
      layers: [
        { label: 'Service control policy (SCP)', detail: 'Set by the organisation. Limits what any principal in an account can do; grants nothing.', tone: 'muted' },
        { label: 'Permissions boundary', detail: 'Set on a user or role. The most it may ever do; grants nothing.', tone: 'warn' },
        { label: 'Identity-based policy', detail: 'Attached to a user, group or role. Grants what that principal may do.', tone: 'primary' },
        { label: 'Resource-based policy', detail: 'Attached to a bucket, queue or key. Grants or denies who may touch this resource.', tone: 'accent' },
      ],
    },
    {
      type: 'table',
      head: ['Policy type', 'Attached to', 'Can grant', 'Can deny'],
      rows: [
        ['Identity-based', 'User, group, role', 'Yes', 'Yes'],
        ['Resource-based', 'Bucket, queue, KMS key…', 'Yes', 'Yes'],
        ['Permissions boundary', 'User or role', 'No, only limits', 'Yes'],
        ['Service control policy', 'Organisation, OU, account', 'No, only limits', 'Yes'],
      ],
    },
    {
      type: 'callout',
      tone: 'warn',
      title: 'You cannot out-allow a deny',
      text: 'When a request fails with AccessDenied, adding more Allow statements, or even `AdministratorAccess`, does not help if a Deny applies. Read the error message to the end: AWS says whether the deny was **explicit** and in which kind of policy, or whether **no** policy allowed the action.',
    },
    {
      type: 'sequence',
      title: 'An application on a role, from credentials to a decision',
      actors: ['App', 'STS', 'S3', 'IAM'],
      messages: [
        { from: 0, to: 1, label: 'AssumeRole orders-app' },
        { from: 1, to: 0, label: 'ASIA… key, secret, session token', note: 'expires in 1 hour' },
        { from: 0, to: 2, label: 'GetObject, signed with SigV4' },
        { from: 2, to: 3, label: 'principal, action, resource, context' },
        { from: 3, to: 2, label: 'Allow or Deny' },
        { from: 2, to: 0, label: '200 OK or 403 AccessDenied' },
      ],
    },
    {
      type: 'callout',
      tone: 'tip',
      title: 'Least privilege, and who is responsible for it',
      text: 'Under the **shared responsibility model**, AWS secures the hardware, the hypervisor and the IAM service itself; what your policies allow is your responsibility. Prefer roles over users with access keys, grant the specific actions on the specific ARNs a workload needs, and use Deny statements for guardrails that must hold no matter what someone grants later.',
    },
  ],
  check: [
    {
      question: 'A role\'s identity policy allows `s3:*` on a bucket. The bucket policy has a statement that denies `s3:DeleteObject` without MFA. The role, without MFA, calls DeleteObject. What happens?',
      options: [
        'Allowed, because the identity policy is more specific about the role.',
        'Denied, because an explicit deny overrides any allow.',
        'Allowed, because `s3:*` includes DeleteObject.',
        'It depends on which policy was attached last.',
      ],
      answer: 1,
      explanation: 'All applicable policies are evaluated together and order does not matter. A matching Deny anywhere ends the evaluation with deny.',
    },
    {
      question: 'No policy mentions the payroll bucket at all. A role calls GetObject on one of its objects. What is the result?',
      options: [
        'Allowed, because nothing denies it.',
        'Allowed for roles in the same account.',
        'Denied: every request starts as denied and nothing allowed it.',
        'Denied only if the bucket has Block Public Access enabled.',
      ],
      answer: 2,
      explanation: 'IAM is deny by default. Without an Allow from an applicable policy, the implicit deny stands; nobody needs to write a Deny for that.',
    },
    {
      question: 'A permissions boundary on a role allows only `s3:GetObject`. Its identity policy allows `s3:*`. Which actions can the role perform?',
      options: [
        'All of S3, because the identity policy grants it.',
        'Only s3:GetObject: the effective permissions are what both allow.',
        'None, because the two policies conflict.',
        'Everything except s3:GetObject.',
      ],
      answer: 1,
      explanation: 'A boundary never grants anything; it caps what the identity policy can grant. The role ends up with the intersection of the two.',
    },
    {
      question: 'Which policy lets the role read objects but not list them or change the bucket\'s policy?',
      options: [
        '`s3:*` on `arn:aws:s3:::techverse-invoices/*`',
        '`s3:GetObject` on `arn:aws:s3:::techverse-invoices`',
        '`s3:GetObject` on `arn:aws:s3:::techverse-invoices/*`',
        '`s3:Get*` on `*`',
      ],
      answer: 2,
      explanation: 'GetObject acts on object ARNs, which end in `/key`, so the resource needs `/*`. The bucket ARN alone matches no object, `s3:*` would also allow DeleteObject, and `s3:Get*` on `*` reaches every bucket in the account.',
    },
  ],
};
