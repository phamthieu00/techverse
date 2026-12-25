import type { Lesson } from '@techverse/domain-contracts';

export const lesson: Lesson = {
  blocks: [
    { type: 'heading', text: 'A computer you rent by the second' },
    {
      type: 'p',
      text: 'An EC2 instance is a virtual machine on a physical host in one Availability Zone. You never pick the host; you describe the machine and EC2 finds room for it. Every instance is the sum of a few choices: an **instance type** (how many vCPUs, how much memory, which CPU architecture), an **AMI** (the disk image it boots), its **volumes**, a subnet and security groups, and optionally an **IAM role** handed over through an instance profile. Linux instances are billed per second while running, with a one-minute minimum; a stopped instance costs nothing for compute, but its EBS volumes keep costing.',
    },
    {
      type: 'terms',
      items: [
        { term: 'Instance type', definition: 'A fixed bundle of vCPUs, memory, network bandwidth and sometimes local disks, such as `m7i.large`: 2 vCPU, 8 GiB.' },
        { term: 'AMI', definition: 'Amazon Machine Image: a snapshot of a root volume plus metadata such as the CPU architecture (`x86_64` or `arm64`) and the boot mode.' },
        { term: 'EBS volume', definition: 'Elastic Block Store: a network-attached disk that lives independently of the instance, in one AZ unless you create it as a Multi-AZ volume, which keeps a synchronous standby copy in a second one. `gp3` is the default type: 3000 IOPS and 125 MiB/s included.' },
        { term: 'Instance store', definition: 'NVMe disks physically in the host, on types with a `d` in the name. Fast and free, and gone when the instance stops or terminates.' },
        { term: 'User data', definition: 'Up to 16 KB you pass at launch. cloud-init on the instance reads it on first boot and runs it if it is a script or a cloud-config document.' },
        { term: 'IMDS', definition: 'The instance metadata service at `169.254.169.254`: instance ID, user data, and the temporary credentials of the instance\'s role.' },
        { term: 'Launch template', definition: 'A versioned recipe for an instance: AMI, type, metadata options, instance profile, user data, volumes.' },
        { term: 'Auto Scaling group', definition: 'Keeps the number of healthy instances at the desired capacity, launching from a launch template and replacing instances that fail health checks.' },
      ],
    },
    { type: 'heading', text: 'Reading an instance type' },
    {
      type: 'table',
      head: ['Family', 'Optimised for', 'Example', 'vCPU / memory'],
      rows: [
        ['t3, t4g', 'Burstable: a baseline share of CPU plus credits', 't3.medium', '2 / 4 GiB'],
        ['m7i, m7g', 'General purpose, 1 vCPU : 4 GiB', 'm7i.large', '2 / 8 GiB'],
        ['c7i, c7g', 'Compute, 1 vCPU : 2 GiB', 'c7g.large', '2 / 4 GiB'],
        ['r7i, r7g', 'Memory, 1 vCPU : 8 GiB', 'r7g.large', '2 / 16 GiB'],
        ['c7gd, i4i', 'Local NVMe instance store', 'c7gd.large', '2 / 4 GiB + 118 GB'],
      ],
    },
    {
      type: 'p',
      text: 'Read `c7gd.large` from left to right: family **c** (compute), generation **7**, **g** for AWS Graviton, an `arm64` CPU, **d** for local NVMe disks, and size **large**. Each size up doubles vCPUs and memory: `large`, `xlarge`, `2xlarge`. The architecture matters before anything else: an `arm64` AMI does not boot on an Intel type, and RunInstances refuses the pair with `InvalidParameterValue: The architecture ... does not match`. Memory matters next: a JVM with a 2 GiB heap is about 2.6 GiB resident and does not fit on a 1 GiB `t3.micro` once the OS has taken its share; the kernel\'s OOM killer decides that, not EC2. Burstable `t3` instances default to **unlimited** credit mode, so sustained load does not throttle them, it bills you for surplus credits instead.',
    },
    { type: 'heading', text: 'Disks: EBS and instance store' },
    {
      type: 'table',
      head: ['', 'EBS volume', 'Instance store'],
      rows: [
        ['Where it lives', 'Storage servers in the AZ, reached over the network', 'NVMe drives in the host itself'],
        ['After a reboot', 'Intact', 'Intact'],
        ['After a stop and start', 'Intact, reattached on the new host', 'Gone: the instance moves to a different host'],
        ['After termination', 'Deleted if DeleteOnTermination=true, the default for the root volume', 'Gone'],
        ['Backups', 'Snapshots to S3, incremental', 'None; copy the data elsewhere yourself'],
      ],
    },
    {
      type: 'callout',
      tone: 'warn',
      title: 'Disposable by design',
      text: 'Treat the root volume as disposable: it is created from the AMI\'s snapshot at launch and deleted at termination. Anything that must outlive an instance belongs on a separate EBS volume with `DeleteOnTermination=false`, in S3, or in a database. Instance store is for caches and scratch space that you can lose at any moment.',
    },
    { type: 'heading', text: 'First boot: user data and cloud-init' },
    {
      type: 'code',
      title: 'User data that turns a bare Amazon Linux 2023 instance into an app server',
      code: [
        '#!/bin/bash',
        'set -euo pipefail',
        'dnf install -y docker',
        'systemctl enable --now docker',
        'aws ecr get-login-password --region eu-west-1 \\',
        '  | docker login --username AWS --password-stdin 123456789012.dkr.ecr.eu-west-1.amazonaws.com',
        'docker run -d --name orders-app --restart unless-stopped -p 8080:8080 \\',
        '  123456789012.dkr.ecr.eu-west-1.amazonaws.com/orders-app:2026.12.22',
      ].join('\n'),
    },
    {
      type: 'list',
      items: [
        'cloud-init decides what user data is from its first bytes: `#!` makes it a script, `#cloud-config` makes it YAML configuration. Anything else, including a comment line above the shebang, is logged as "Unhandled non-multipart (text/x-not-multipart) userdata" and ignored, and `cloud-init status` still says `done`.',
        'A user-data script runs once per instance, as root, late in the first boot. Stopping and starting the instance does not run it again.',
        'Its output goes to `/var/log/cloud-init-output.log`; cloud-init\'s own decisions are in `/var/log/cloud-init.log`.',
        'The API carries user data base64-encoded. To read what an instance really got, decode it: `base64 -d | cat -A` also shows stray characters and line endings.',
        'Anything slow here, such as installing packages, delays the moment the app is ready. Baking it into your own AMI makes boots shorter and more predictable.',
      ],
    },
    { type: 'heading', text: 'The metadata service and IMDSv2' },
    {
      type: 'sequence',
      title: 'An AWS SDK inside a container gets the role\'s credentials',
      actors: ['SDK in container', 'Host (docker0)', 'IMDS 169.254.169.254'],
      messages: [
        { from: 0, to: 2, label: 'PUT /latest/api/token', note: 'X-aws-ec2-metadata-token-ttl-seconds: 21600' },
        { from: 2, to: 1, label: 'token, IP TTL = hop limit' },
        { from: 1, to: 0, label: 'forwarded only if TTL is still above 1', note: 'hop limit 1 dies here' },
        { from: 0, to: 2, label: 'GET /latest/meta-data/iam/security-credentials/orders-app', note: 'X-aws-ec2-metadata-token' },
        { from: 2, to: 0, label: 'AccessKeyId ASIA…, SecretAccessKey, Token, Expiration' },
      ],
    },
    {
      type: 'p',
      text: 'IMDSv1 answers any GET from the instance, which means a server-side request forgery bug in your app can read the role\'s credentials for an attacker. IMDSv2 requires a session token obtained with a PUT first, which a typical SSRF cannot send. Set `HttpTokens=required` to turn IMDSv1 off. The token reply leaves IMDS with an IP TTL equal to `HttpPutResponseHopLimit`; the API default is 1, which is enough for a process on the host but not for a container behind the docker0 bridge, one hop further. With a limit of 1 the SDK waits for a token that never arrives, falls back to IMDSv1, and gets `401 Unauthorized`. Without an instance profile there are no credentials at all: the same path answers `404 Not Found`.',
    },
    {
      type: 'code',
      title: 'IMDSv2 only, reachable from containers',
      code: [
        'aws ec2 modify-instance-metadata-options --instance-id i-0d4f6a8c1e3b57902 \\',
        '  --http-tokens required --http-put-response-hop-limit 2 --http-endpoint enabled',
        '',
        '# In a launch template:',
        '"MetadataOptions": { "HttpTokens": "required", "HttpPutResponseHopLimit": 2 }',
      ].join('\n'),
    },
    { type: 'heading', text: 'Fleets: launch templates and Auto Scaling groups' },
    {
      type: 'stack',
      title: 'From image to a self-healing fleet',
      layers: [
        { label: 'AMI', detail: 'What the root volume starts as. One per architecture.', tone: 'muted' },
        { label: 'Launch template version', detail: 'AMI, type, metadata options, instance profile, user data. Immutable; you create a new version to change it.', tone: 'primary' },
        { label: 'Auto Scaling group', detail: 'Min, max and desired capacity across subnets in several AZs. Launches from the template\'s default or latest version.', tone: 'accent' },
        { label: 'Health checks', detail: 'EC2 status checks always; ELB health checks if you turn them on. A grace period after launch during which failures are ignored.', tone: 'warn' },
        { label: 'Instance refresh', detail: 'Replaces running instances in batches after you change the template, since existing instances never pick up a new version.', tone: 'good' },
      ],
    },
    {
      type: 'p',
      text: 'With the default **EC2** health check type, the group only replaces instances whose VM fails its status checks: an instance with a crashed app stays InService forever. With **ELB** health checks the group also trusts the target group\'s verdict, but only after `HealthCheckGracePeriod`. Make the grace period longer than the time from launch to the target\'s first healthy verdict, or the group terminates every instance just before it would have become healthy. The API default is 0 seconds; the console suggests 300. To look inside an instance, prefer **Session Manager** to SSH: `aws ssm start-session --target i-…` needs the SSM agent (preinstalled on Amazon Linux 2023), the `AmazonSSMManagedInstanceCore` policy on the role and a path to the SSM endpoints, but no open port 22 and no key pair. A key pair, if you use one, is only a public key that cloud-init writes into `~/.ssh/authorized_keys` on first boot.',
    },
    { type: 'heading', text: 'Spot instances' },
    {
      type: 'p',
      text: 'Spot instances run on spare EC2 capacity at a discount that is often 60 to 90 percent. There is no bidding any more: you pay the current Spot price, and EC2 can take the instance back whenever it needs the capacity. You get a two-minute warning, published at `/latest/meta-data/spot/instance-action` in IMDS and as an EventBridge event; before that, an optional rebalance recommendation may tell you the risk has gone up. Use Spot for work that is stateless or checkpoints often, give the group several instance types across several AZs, and use the `price-capacity-optimized` allocation strategy so it picks pools that are less likely to be reclaimed.',
    },
    {
      type: 'callout',
      tone: 'info',
      title: 'Where this building simplifies',
      text: 'The labs use fixed timings (25 s boot, 110 s user data, 45 s warm-up) and a health model in which the group judges an instance exactly once, when its grace period ends. cloud-init also understands MIME multipart, gzip and `#include` user data, which are left out. The IMDSv1 fallback and its timeout vary between SDKs and their versions; here every SDK waits one second and then falls back. Prices are not modelled.',
    },
  ],
  check: [
    {
      question: 'A launch template pairs an `arm64` Amazon Linux AMI with `m7i.large`. What happens when the group launches?',
      options: [
        'The instance boots in emulation mode, slower.',
        'RunInstances fails with InvalidParameterValue: the architectures do not match.',
        'EC2 silently picks the x86_64 version of the AMI.',
        'The instance launches but fails its status checks.',
      ],
      answer: 1,
      explanation: 'An AMI is built for one CPU architecture. m7i is Intel (x86_64), so EC2 rejects the request before placing anything; use m7g or an x86_64 AMI.',
    },
    {
      question: 'An app in a Docker container on the default bridge cannot get credentials after you set `HttpTokens=required`. The instance profile is attached. Which change fixes it?',
      options: [
        'Set HttpTokens back to optional.',
        'Attach AdministratorAccess to the role.',
        'Set HttpPutResponseHopLimit to 2.',
        'Open port 80 to 169.254.169.254 in the security group.',
      ],
      answer: 2,
      explanation: 'The token reply leaves IMDS with TTL equal to the hop limit and dies at the bridge with a limit of 1. The fallback to IMDSv1 then gets 401. A limit of 2 lets the token reach the container. Security groups do not filter IMDS traffic.',
    },
    {
      question: 'Which data survives a stop and start of a `c7gd.large`?',
      options: [
        'Everything: stop and start is like a reboot.',
        'Only the instance store, because it is local.',
        'Nothing, because the root volume is recreated from the AMI.',
        'The EBS volumes, but not the instance store.',
      ],
      answer: 3,
      explanation: 'A stopped instance usually starts on a different host. EBS volumes are reattached there; the NVMe instance store belonged to the old host and is lost.',
    },
    {
      question: 'User data begins with the line `# bootstrap, managed by terraform` and then `#!/bin/bash`. What does cloud-init do?',
      options: [
        'Logs "Unhandled non-multipart userdata", runs nothing and reports status done.',
        'Runs the script, because comments are ignored by bash.',
        'Fails the boot and marks the instance impaired.',
        'Runs the script with /bin/sh instead of bash.',
      ],
      answer: 0,
      explanation: 'cloud-init decides what user data is from its first bytes. Without `#!` or `#cloud-config` at the very start, the content is unrecognised and quietly skipped.',
    },
    {
      question: 'With ELB health checks, an instance becomes healthy 210 seconds after launch. The grace period is 60 seconds. What do you see?',
      options: [
        'The instance is healthy at 210 s and stays.',
        'The group replaces every instance before it becomes healthy, over and over.',
        'The load balancer waits for the grace period before sending checks.',
        'Nothing; grace periods only apply to EC2 health checks.',
      ],
      answer: 1,
      explanation: 'Once the grace period ends the group acts on the ELB verdict. At 60 s the target is still unhealthy, so the instance is terminated, and its replacement goes through the same 210 seconds.',
    },
  ],
};
