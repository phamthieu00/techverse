import type { Lesson } from '@techverse/domain-contracts';

export const lesson: Lesson = {
  blocks: [
    { type: 'heading', text: 'Where things are, and who looks after them' },
    {
      type: 'p',
      text: 'The primer judged one request inside one account. Real companies run dozens of accounts, and most hard permission problems happen on the border between two of them. Before the policies, the map. AWS is divided into **Regions**, such as `eu-west-1` in Ireland: separate places with separate copies of almost every service. A Region consists of several **Availability Zones** (AZs), each one or more data centres with their own power, cooling and network, close enough to one another for replication within single-digit milliseconds and far enough apart that a fire or a flood should not take two. You survive the loss of a data centre by using several AZs, and the loss of a Region only by planning for a second one.',
    },
    {
      type: 'code',
      title: 'The same letter can mean another building',
      code: [
        '$ aws ec2 describe-availability-zones --region eu-west-1 \\',
        '    --query "AvailabilityZones[].[ZoneName,ZoneId]" --output text',
        'eu-west-1a   euw1-az3',
        'eu-west-1b   euw1-az1',
        'eu-west-1c   euw1-az2',
      ].join('\n'),
    },
    {
      type: 'p',
      text: 'In older Regions such as `eu-west-1` and `us-east-1`, accounts created before November 2025 each got their own mapping of letters to zones, so that customers who all picked "a" did not fill one building. When two accounts must agree on a zone, for a shared subnet or to avoid cross-zone traffic, compare the **zone ID** (`euw1-az1`), never the letter. A few services are not regional at all: IAM, Organizations, Route 53 and CloudFront have one control plane for the whole world, which will matter as soon as you write a Region guardrail.',
    },
    {
      type: 'table',
      head: ['Under the shared responsibility model', 'AWS looks after', 'You look after'],
      rows: [
        ['EC2', 'Buildings, hardware, hypervisor', 'Guest operating system and its patches, firewall rules, data, IAM'],
        ['RDS', 'The above, plus the operating system and database patches you schedule', 'Schema, users, parameters, who can reach it, data'],
        ['S3', 'The above, plus durability and the whole storage service', 'Bucket policies, encryption choices, what you put there'],
        ['Any service', 'IAM evaluates policies correctly', 'What your policies say'],
      ],
    },
    { type: 'heading', text: 'Why one account is not enough' },
    {
      type: 'p',
      text: 'An account is the strongest wall AWS offers. By default nothing in one account can touch another, quotas are counted per account, and the bill is split per account without a single tag. An administrator of a test account cannot delete production, because production is somewhere else. **AWS Organizations** ties the accounts together: one **management account** creates the others and pays the consolidated bill, and the member accounts sit in a tree of **organizational units** (OUs). Policies attached to an OU reach every account below it.',
    },
    {
      type: 'stack',
      title: 'A small organization',
      layers: [
        { label: 'Management account', detail: 'Billing and the organization itself. No workloads: guardrails do not apply here.', tone: 'warn' },
        { label: 'Security OU', detail: 'An audit account that reads everything, and a log archive that nobody can edit.', tone: 'muted' },
        { label: 'Infrastructure OU', detail: 'Shared things: the CI pipeline (tooling), networking.', tone: 'accent' },
        { label: 'Workloads OU', detail: 'One account per application and environment, such as orders-prod and orders-staging.', tone: 'primary' },
      ],
    },
    { type: 'heading', text: 'Guardrails: SCPs and RCPs' },
    {
      type: 'p',
      text: 'A **service control policy** (SCP) limits what the principals of the accounts below it can do, the root user of a member account included. It grants nothing. For a request to pass, there must be an Allow in the SCPs at **every** level (root, each OU, the account) and a Deny at none. That is why AWS attaches `FullAWSAccess` everywhere when you switch SCPs on: replace it at one level with something narrower, and everything below shrinks to that. SCPs never apply to the management account or to service-linked roles.',
    },
    {
      type: 'code',
      title: 'An SCP that keeps workloads in one Region',
      code: [
        '{',
        '  "Version": "2012-10-17",',
        '  "Statement": [{',
        '    "Sid": "HomeRegionOnly",',
        '    "Effect": "Deny",',
        '    "NotAction": ["iam:*", "sts:*", "organizations:*", "route53:*", "cloudfront:*", "support:*"],',
        '    "Resource": "*",',
        '    "Condition": { "StringNotEquals": { "aws:RequestedRegion": "eu-west-1" } }',
        '  }]',
        '}',
      ].join('\n'),
    },
    {
      type: 'callout',
      tone: 'warn',
      title: 'NotAction is not a detail',
      text: 'Calls to global services arrive with `aws:RequestedRegion` set to `us-east-1`. Write the same Deny with `"Action": "*"` and nobody below that OU can create a role or change a DNS record any more. The list above is a start; check which other global services you use. Try every new SCP on an OU with one test account before you move it up.',
    },
    {
      type: 'p',
      text: 'An SCP says nothing about strangers, because strangers are not principals of your accounts. If somebody writes a bucket policy with `"Principal": "*"`, no SCP of yours stops the outside reader. A **resource control policy** (RCP) covers that half: it is attached to the same tree, but limits what anyone at all may do to the **resources** in those accounts. It works for a list of services that started with S3, STS, KMS, SQS and Secrets Manager and has grown since. A typical one denies `s3:*` when `aws:PrincipalOrgID` is not your organization, with an exception for `aws:PrincipalIsAWSService`: when CloudTrail writes its log files, the caller is AWS itself and belongs to no organization.',
    },
    { type: 'heading', text: 'Permissions boundaries: letting others create roles' },
    {
      type: 'p',
      text: 'Developers need to create roles for their functions. But whoever may create a role and attach policies may create an administrator and become it. A **permissions boundary** solves this, if you use it the right way round. Putting a boundary on the developers caps the developers, not the roles they make. Instead, allow `iam:CreateRole` only on the **condition** that the new role carries your boundary, and deny removing the boundary or editing the policy that defines it.',
    },
    {
      type: 'code',
      title: 'In the developers\' identity policy',
      code: [
        '{ "Effect": "Allow",',
        '  "Action": ["iam:CreateRole", "iam:AttachRolePolicy", "iam:PutRolePolicy"],',
        '  "Resource": "arn:aws:iam::123456789012:role/app-*",',
        '  "Condition": { "StringEquals": {',
        '    "iam:PermissionsBoundary": "arn:aws:iam::123456789012:policy/workload-boundary" } } },',
        '{ "Effect": "Deny",',
        '  "Action": ["iam:DeleteRolePermissionsBoundary"],',
        '  "Resource": "*" },',
        '{ "Effect": "Deny",',
        '  "Action": ["iam:CreatePolicyVersion", "iam:SetDefaultPolicyVersion", "iam:DeletePolicyVersion"],',
        '  "Resource": "arn:aws:iam::123456789012:policy/workload-boundary" }',
      ].join('\n'),
    },
    { type: 'heading', text: 'Crossing the border: two evaluations' },
    {
      type: 'p',
      text: 'When caller and resource live in different accounts, AWS evaluates the request twice, once on each side, and **both must allow it**. This is the rule that surprises people, because inside one account a bucket policy that names a role is enough. The reason is ownership: the resource\'s owner decides who may touch it, and the caller\'s owner decides what its people may do elsewhere. Neither can speak for the other.',
    },
    {
      type: 'table',
      head: ['Question', 'Same account', 'Different accounts'],
      rows: [
        ['Identity policy allows, resource policy silent', 'Allowed (not for role trust and KMS key policies)', 'Denied'],
        ['Resource policy names the role, identity policy silent', 'Allowed', 'Denied'],
        ['Both allow', 'Allowed', 'Allowed'],
        ['Whose SCPs are checked', 'The account\'s', 'The caller\'s account only'],
        ['Whose RCPs are checked', 'The account\'s', 'The resource\'s account only'],
      ],
    },
    {
      type: 'sequence',
      title: 'The usual way across: assume a role on the other side',
      actors: ['ci-deploy (tooling)', 'STS', 'S3 (orders-prod)'],
      messages: [
        { from: 0, to: 1, label: 'AssumeRole orders-deployer', note: 'tooling: identity policy allows it. orders-prod: trust policy names ci-deploy.' },
        { from: 1, to: 0, label: 'ASIA… credentials, 1 hour' },
        { from: 0, to: 2, label: 'PutObject as assumed-role/orders-deployer', note: 'now a request inside orders-prod' },
        { from: 2, to: 0, label: '200 OK' },
      ],
    },
    {
      type: 'p',
      text: 'The role\'s **trust policy** is its resource policy. Its principal can be one role, or an account written as `arn:aws:iam::444455556666:root`. That `:root` does not mean the root user: it hands the decision to that account, and every principal there with a matching `sts:AssumeRole` permission gets in. When you name a role, IAM stores its unique ID behind the ARN. Delete that role and create one with the same name, and the trust is gone; the policy now shows a bare `AROA…`. One limit to know: a session that was itself obtained from a role (**role chaining**) lasts at most one hour, whatever `MaxSessionDuration` says.',
    },
    {
      type: 'callout',
      tone: 'info',
      title: 'The confused deputy and the external ID',
      text: 'A vendor that monitors a thousand customers calls all their roles from one account. If your trust policy only names that account, another customer can type **your** role ARN into the vendor\'s form and look at your data: the vendor is a deputy with real authority, confused about whose errand it runs. So the vendor gives each customer a unique **external ID** and always sends the ID of the customer it is working for, and you require it: `"Condition": { "StringEquals": { "sts:ExternalId": "cw-7f3a91c2e4" } }`. The vendor must generate it, so that no two customers can share one. It is not a password: keep the vendor\'s account in `Principal`.',
    },
    { type: 'heading', text: 'People: IAM Identity Center in outline' },
    {
      type: 'p',
      text: 'Nobody should have an IAM user in each of thirty accounts. **IAM Identity Center** holds the people, or connects to the directory you already have, and you assign groups to accounts with a **permission set**. For every assignment it creates a role named `AWSReservedSSO_…` in the target account and keeps it up to date. Engineers run `aws sso login` and get temporary credentials for one account and one permission set, one hour by default and twelve at most. How the directory and SAML or SCIM sit behind this belongs to the IAM Armory on the Security island.',
    },
    { type: 'heading', text: 'Reading a refusal across accounts' },
    {
      type: 'list',
      ordered: true,
      items: [
        'Run `aws sts get-caller-identity` first. Half of these tickets are the wrong profile or the wrong account.',
        'Read the message to the end. "with an explicit deny in a service control policy" sends you to the organization\'s administrators; "because no identity-based policy allows" is yours. A cross-account refusal often has no reason at all, only "is not authorized to perform".',
        'Check the caller\'s side: SCPs from the root down to its account, identity policy, boundary, session policy.',
        'Check the resource\'s side: RCPs, then the resource or trust policy. Compare the principal character by character, and look for a bare `AROA…`.',
        'Compare the conditions with what is really sent: the external ID, the organization ID, the Region.',
        'If the object is encrypted with a customer managed KMS key, its key policy is one more resource policy that has to let the other account in.',
      ],
    },
  ],
  check: [
    {
      question: 'An administrator with `AdministratorAccess` in the account orders-prod is refused `ec2:RunInstances`: "because no service control policy allows the ec2:RunInstances action". What is the most likely cause?',
      options: [
        'An SCP somewhere above contains a Deny for EC2.',
        'The administrator needs an EC2 Allow in a resource policy.',
        'FullAWSAccess was replaced or removed at some level between the root and the account, and nothing there allows EC2.',
        'SCPs do not cover administrators, so the message must be about another account.',
      ],
      answer: 2,
      explanation: '"No service control policy allows" is an implicit deny: an Allow is missing at one level. A Deny would read "with an explicit deny in a service control policy". SCPs cover every principal of a member account, administrators and the root user included.',
    },
    {
      question: 'The bucket policy in account B allows the role R of account A to call `s3:GetObject`. R\'s identity policy does not mention the bucket. What happens?',
      options: [
        'Denied: across accounts, both the identity policy and the resource policy must allow.',
        'Allowed: a resource policy that names the role is enough.',
        'Allowed, but only if both accounts are in the same organization.',
        'Denied, because bucket policies cannot name principals of other accounts.',
      ],
      answer: 0,
      explanation: 'The caller\'s account and the resource\'s account are evaluated separately. Inside one account the bucket policy alone would do; the organization makes no difference to this rule.',
    },
    {
      question: 'A bucket in a member account has been made public by mistake. Which organization policy can keep outsiders from reading it?',
      options: [
        'An SCP on the OU that denies `s3:GetObject` to everyone outside the organization.',
        'A permissions boundary on the role that owns the bucket.',
        'An SCP on the management account.',
        'An RCP on the OU that denies `s3:*` when `aws:PrincipalOrgID` is not yours, with an exception for AWS services.',
      ],
      answer: 3,
      explanation: 'SCPs and boundaries limit your own principals, and an outsider is not one of them. An RCP travels with the resource and applies whoever asks. The exception keeps deliveries such as CloudTrail logs working.',
    },
    {
      question: 'Why does a vendor give every customer a different external ID?',
      options: [
        'It is a shared password that proves the request comes from the vendor.',
        'It lets your trust policy check on whose behalf the vendor is calling, so another customer cannot point the vendor at your role.',
        'It encrypts the credentials that STS returns.',
        'It replaces the vendor\'s account number in the trust policy.',
      ],
      answer: 1,
      explanation: 'The vendor\'s identity is already proven by its account. What the trust policy cannot see without the external ID is which customer the vendor is serving. AWS does not treat the ID as a secret, so the principal must still be the vendor\'s account.',
    },
  ],
};
