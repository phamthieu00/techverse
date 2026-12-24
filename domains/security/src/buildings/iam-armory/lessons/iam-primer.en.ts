import type { Lesson } from '@techverse/domain-contracts';

export const lesson: Lesson = {
  blocks: [
    { type: 'heading', text: 'Who may do what, to which resource' },
    {
      type: 'p',
      text: 'An API gateway asks "may this user call this route?". A cloud account asks the same question millions of times a second, about people, servers, pipelines and functions. **Identity and access management** (IAM) is the system that answers it: every caller is a **principal**, every permission is written in a **policy**, and every API call is checked against those policies before anything happens. The examples here use AWS IAM syntax because it is the most widespread; Google Cloud, Azure and Kubernetes RBAC follow the same ideas with different names.',
    },
    {
      type: 'terms',
      items: [
        { term: 'Principal', definition: 'Whoever makes the request: a human user, or a **role** that a person or a workload has assumed. Each request is signed with the principal\'s credentials, so the service knows who is asking before it decides anything.' },
        { term: 'Role', definition: 'An identity with permissions but no password or permanent key. Someone who is allowed to by the role\'s **trust policy** assumes it and receives temporary credentials, typically valid for one hour.' },
        { term: 'Policy', definition: 'A JSON document of **statements**. Each statement has an `Effect` (`Allow` or `Deny`), the `Action`s it covers such as `s3:GetObject`, and the `Resource`s, named by ARN, that it applies to.' },
        { term: 'Permissions boundary', definition: 'A policy attached to a role that grants nothing by itself. It sets the **maximum**: the role can only ever do what both its own policies and the boundary allow.' },
        { term: 'Workload identity', definition: 'A way for a program to get credentials without storing a key: the platform gives it a signed token (in Kubernetes, a projected service-account token), and it exchanges that token for short-lived role credentials.' },
      ],
    },
    {
      type: 'code',
      title: 'invoice-worker-access: the policy of the invoice worker\'s role',
      code: [
        '{',
        '  "Version": "2012-10-17",',
        '  "Statement": [',
        '    {',
        '      "Sid": "ReadIncoming",',
        '      "Effect": "Allow",',
        '      "Action": "s3:GetObject",',
        '      "Resource": "arn:aws:s3:::invoices-prod/incoming/*"',
        '    },',
        '    {',
        '      "Sid": "WriteProcessed",',
        '      "Effect": "Allow",',
        '      "Action": "s3:PutObject",',
        '      "Resource": "arn:aws:s3:::invoices-prod/processed/*"',
        '    }',
        '  ]',
        '}',
      ].join('\n'),
    },
    { type: 'heading', text: 'How a request is evaluated' },
    {
      type: 'list',
      ordered: true,
      items: [
        '**Start from deny.** Every request begins denied. Nothing is allowed because nobody forbade it.',
        '**Look for an explicit Deny.** If any statement in any policy that applies has `Effect: Deny` and matches the action and the resource, the answer is deny, whatever else says allow.',
        '**Look for an Allow.** Otherwise, an identity policy must contain a matching `Allow`. If a permissions boundary is attached, the boundary must allow it as well: effective permissions are the intersection.',
        '**No Allow found: implicit deny.** The caller gets 403 `AccessDenied`. Real accounts add more layers (organization SCPs, resource policies such as bucket policies, session policies), but each one can only narrow the result or, for resource policies, add an Allow; a matching Deny anywhere still wins.',
      ],
    },
    {
      type: 'table',
      head: ['', 'Explicit deny', 'Implicit deny', 'Allow'],
      rows: [
        ['What happened', 'A matching `Deny` statement', 'No matching `Allow` (in a policy, or in the boundary)', 'An `Allow` matched, the boundary agrees, nothing denies'],
        ['Answer', '403 AccessDenied', '403 AccessDenied', '200, 204, …'],
        ['How to change it', 'Narrow or remove the Deny; another Allow never helps', 'Add the missing Allow, in the layer that lacks it', '—'],
      ],
    },
    {
      type: 'callout',
      tone: 'warn',
      title: 'Wildcards are where privilege escalates',
      text: '`"Action": "*"` with `"Resource": "*"` is full control of the account. Even narrower wildcards can be dangerous: `s3:*` includes `s3:DeleteObject` and `s3:PutBucketPolicy`, and a role that may call `iam:CreateAccessKey`, `iam:AttachRolePolicy` or `iam:PassRole` can often turn itself, or a new identity, into an administrator. Grant IAM actions to almost nothing.',
    },
    { type: 'heading', text: 'Machines need identities too' },
    {
      type: 'sequence',
      title: 'A pod gets credentials without storing a key',
      actors: ['kubelet', 'pod', 'STS', 'S3'],
      messages: [
        { from: 0, to: 1, label: 'projected service-account token (JWT)', note: 'sub = system:serviceaccount:billing:invoice-worker' },
        { from: 1, to: 2, label: 'AssumeRoleWithWebIdentity', note: 'trust policy checks iss, sub and aud' },
        { from: 2, to: 1, label: 'temporary credentials, valid 1 h' },
        { from: 1, to: 3, label: 'GetObject, signed with SigV4' },
        { from: 3, to: 1, label: '200, or 403 AccessDenied' },
      ],
    },
    { type: 'heading', text: 'Least privilege in practice' },
    {
      type: 'list',
      items: [
        '**Start from nothing and add.** Grant the actions a workload is seen to need, not the ones it might need one day. Removing a permission later is much harder than never granting it.',
        '**Scope resources, not just actions.** `s3:GetObject` on `invoices-prod/incoming/*` is a different promise from `s3:GetObject` on `*`, which reads every bucket in the account.',
        '**One role per workload.** When two services share a role, each gets the other\'s permissions, and the audit log can no longer tell them apart.',
        '**Prefer short-lived credentials.** Roles and workload identity hand out keys that expire in an hour. A long-lived access key in an environment variable or an image is valid until somebody notices it leaked.',
        '**Put guardrails above the policies.** Explicit denies and permissions boundaries, owned by the security team, cap what any role can become, even after someone attaches a policy that is too broad.',
      ],
    },
    {
      type: 'callout',
      tone: 'tip',
      title: 'Audit, then trim',
      text: 'Every API call, allowed or denied, is recorded in the audit log (AWS CloudTrail, GCP Cloud Audit Logs) with the principal, the action, the resource and the `errorCode`. Comparing what a role is allowed to do with what it actually did over the last 90 days is the most reliable way to find permissions to remove.',
    },
  ],
  check: [
    {
      question: 'A role has a policy allowing s3:Get* on arn:aws:s3:::invoices-prod/* and another policy denying s3:* on arn:aws:s3:::invoices-prod/payroll/*. It requests GetObject on invoices-prod/payroll/2026-12.csv. What happens?',
      options: [
        'Allowed, because the more specific action s3:Get* beats s3:*.',
        'Allowed, because policies are evaluated in the order they were attached.',
        'Denied, because an explicit Deny that matches wins over any Allow.',
        'Denied, but only if no other policy allows it as well.',
      ],
      answer: 2,
      explanation: 'IAM has no notion of specificity or order. Once a Deny statement matches the action and the resource, the request is denied, however many Allows also match.',
    },
    {
      question: 'A role\'s policy allows s3:PutObject on reports-prod/exports/*. Its permissions boundary allows only s3:GetObject on reports-prod/raw/*. What happens to a PutObject on reports-prod/exports/today.csv?',
      options: [
        'Implicit deny: the boundary does not allow it, and effective permissions are the intersection.',
        'Allowed: the boundary only restricts actions it mentions.',
        'Explicit deny: the boundary contains a hidden Deny for everything it does not list.',
        'Allowed, once the role is also given AdministratorAccess.',
      ],
      answer: 0,
      explanation: 'A request must be allowed by the identity policies and by the boundary. The boundary contains no Deny; it simply does not allow the write, which makes it an implicit deny. Adding more identity permissions, even AdministratorAccess, cannot get past the boundary.',
    },
    {
      question: 'Which is the best way to give a pod in Kubernetes access to an S3 bucket?',
      options: [
        'Create an IAM user and put its access key in a Kubernetes Secret.',
        'Bake an access key into the container image so it is always available.',
        'Give the node\'s instance role access to the bucket, so every pod on the node can use it.',
        'Let the pod exchange its projected service-account token for credentials of a role whose trust policy names that service account.',
      ],
      answer: 3,
      explanation: 'Workload identity gives the pod credentials that expire within an hour, tied to one service account. Stored keys live until someone rotates them, and the node\'s role is shared by every pod that lands on that node.',
    },
    {
      question: 'A role has Allow * on *. Why is that a problem, when everything works?',
      options: [
        'It is slower, because the evaluator must check every service.',
        'Whoever gains control of the workload gains control of the whole account, including IAM itself.',
        'It is not a problem as long as the role can only be assumed by one pod.',
        'Wildcards are not valid in the Action element.',
      ],
      answer: 1,
      explanation: 'Permissions are what an attacker inherits. A bug in the invoice worker should leak, at worst, invoices; with Allow * on * it can delete data, create users and keys, and lock the owners out.',
    },
  ],
};
