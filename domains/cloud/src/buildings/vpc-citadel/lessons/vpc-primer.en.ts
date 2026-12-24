import type { Lesson } from '@techverse/domain-contracts';

export const lesson: Lesson = {
  blocks: [
    { type: 'heading', text: 'Your own network inside AWS' },
    {
      type: 'p',
      text: 'A **VPC** (Virtual Private Cloud) is a logically isolated network in one AWS region, defined by a CIDR block such as `10.0.0.0/16`. You divide it into **subnets**, each living in exactly one Availability Zone, and nothing gets in or out until you build the path yourself. Most production VPCs share one shape: a public tier for the few things that must face the internet, and private tiers for everything else.',
    },
    {
      type: 'terms',
      items: [
        { term: 'Subnet', definition: 'A slice of the VPC\'s address range in a single Availability Zone, for example `10.0.1.0/24`.' },
        { term: 'Route table', definition: 'The rules a subnet uses to decide where traffic goes next. Every route table contains a `local` route that covers the whole VPC.' },
        { term: 'Internet gateway', definition: 'The door between a VPC and the internet. It also translates between public addresses and the private addresses that resources actually hold.' },
        { term: 'NAT gateway', definition: 'Lets resources in private subnets open connections out to the internet without being reachable from it.' },
        { term: 'Security group', definition: 'A stateful firewall attached to a network interface. It holds allow rules only; anything that is not allowed is dropped.' },
      ],
    },
    { type: 'heading', text: 'Public or private is a routing decision' },
    {
      type: 'table',
      head: ['Tier', 'Example CIDR', 'Route for 0.0.0.0/0', 'What lives there'],
      rows: [
        ['Public', '10.0.1.0/24', 'Internet gateway', 'Load balancers, NAT gateways'],
        ['Private app', '10.0.11.0/24', 'NAT gateway', 'EC2 instances, containers'],
        ['Private data', '10.0.21.0/24', 'None', 'RDS databases, caches'],
      ],
    },
    {
      type: 'callout',
      tone: 'info',
      title: 'There is no "public" switch',
      text: 'A subnet is public only because its route table sends `0.0.0.0/0` to an internet gateway, and a resource in it is reachable only if it also has a public IP address. Remove that route and the very same subnet is private.',
    },
    {
      type: 'stack',
      title: 'Three tiers, three security groups, each trusting only the one in front',
      layers: [
        { label: 'alb-sg', detail: 'Inbound: TCP 443 from 0.0.0.0/0', tone: 'accent' },
        { label: 'app-sg', detail: 'Inbound: TCP 8080 from alb-sg', tone: 'primary' },
        { label: 'db-sg', detail: 'Inbound: TCP 5432 from app-sg', tone: 'good' },
      ],
    },
    {
      type: 'table',
      head: ['Property', 'Security group', 'Network ACL'],
      rows: [
        ['Attached to', 'A network interface: an instance, a load balancer, a database', 'A subnet'],
        ['State', 'Stateful: replies to allowed traffic pass automatically', 'Stateless: each direction needs its own rule'],
        ['Rules', 'Allow only; all rules are considered together', 'Allow and deny, evaluated in numbered order'],
        ['Typical use', 'The main firewall of every resource', 'A coarse extra layer, often left at allow-all'],
      ],
    },
    {
      type: 'callout',
      tone: 'warn',
      title: 'A blocked packet makes no noise',
      text: 'A security group does not reject traffic, it silently drops it. The client gets no reset and no error, only a **timeout**. "Connection refused" means you reached the host and nothing was listening; a timeout means something on the path discarded your packets. When you see one, check security groups, network ACLs and route tables, in that order.',
    },
    {
      type: 'code',
      title: 'Letting the app tier reach PostgreSQL',
      code: [
        '# db-sg accepts PostgreSQL only from interfaces that carry app-sg',
        'aws ec2 authorize-security-group-ingress \\',
        '  --group-id sg-09c8e7a6b5d4f3021 \\',
        '  --protocol tcp --port 5432 \\',
        '  --source-group sg-04b2d6f8a1c3e5072',
      ].join('\n'),
    },
  ],
  check: [
    {
      question: 'What makes a subnet public?',
      options: [
        'Its name contains the word "public".',
        'Its instances have security groups that allow 0.0.0.0/0.',
        'Its route table has a route for 0.0.0.0/0 that points to an internet gateway.',
        'It uses a CIDR block from a public address range.',
      ],
      answer: 2,
      explanation: 'Public and private are routing properties. A route to an internet gateway makes the subnet public; a resource in it still needs a public IP address and a security group that lets the traffic in.',
    },
    {
      question: 'An app in a private subnet connects to its RDS database and the connection times out. It is never "refused". What is the most likely cause?',
      options: [
        'The database password is wrong.',
        'The database security group has no inbound rule that allows port 5432 from the app tier.',
        'The query is too slow.',
        'The app instance has no public IP address.',
      ],
      answer: 1,
      explanation: 'A timeout during connect means packets are being dropped silently, which is exactly how a security group denies traffic. A wrong password or a slow query can only show up after the connection is established, and a public IP is irrelevant for traffic that stays inside the VPC.',
    },
    {
      question: 'A security group allows inbound TCP 443. What does the response need in order to leave?',
      options: [
        'Nothing: security groups are stateful, so replies on an allowed connection pass automatically.',
        'An outbound rule for TCP 443.',
        'An outbound rule for the ephemeral ports 1024 to 65535.',
        'A matching entry in the route table.',
      ],
      answer: 0,
      explanation: 'Security groups track connections. Once an inbound connection is allowed, its return traffic flows regardless of the outbound rules. Network ACLs are the stateless ones that need explicit rules in both directions.',
    },
  ],
};
