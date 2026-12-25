import type { Lesson } from '@techverse/domain-contracts';

export const lesson: Lesson = {
  blocks: [
    { type: 'heading', text: 'One VPC is never enough' },
    {
      type: 'p',
      text: 'The primer stayed inside one VPC. Soon there is a second one: another team, another account, a staging copy, a company that yours has bought. Then somebody in an office wants to reach a private address, and an instance without internet access has to read a file from S3. Every one of these is the same question asked again: **which route does the packet take, and which route does the reply take?** The examples use four VPCs, `orders` 10.0.0.0/16, `search` 10.1.0.0/16, `staging` 10.2.0.0/16 and `shared` 10.100.0.0/16, and an office with 192.168.0.0/16.',
    },
    { type: 'heading', text: 'Addresses first, because they are hard to change' },
    {
      type: 'p',
      text: 'A route points to a range of addresses, so two networks that should ever be connected need ranges that do not **overlap**. You choose the range when you create the VPC and cannot change it afterwards; you can only add further blocks. A VPC may be as large as a /16 and as small as a /28, and AWS keeps five addresses of every subnet for itself. So write a plan before the third VPC exists: one large block for the company, one /16 or /20 of it per VPC, a gap for growth, and nothing that the office already uses. VPC IP Address Manager (IPAM) can hand out the blocks, but a table in Git also does the job.',
    },
    { type: 'heading', text: 'Peering: exactly two' },
    {
      type: 'p',
      text: 'A **VPC peering connection** joins two VPCs, in the same or in different accounts and Regions. One side requests it, the other accepts, and then **both** sides add a route to the other\'s range. There is no gateway in the middle, no bottleneck and no hourly price; you pay only for traffic that crosses zones or Regions. Security groups still apply, and within one Region a rule can name a security group of the peer VPC.',
    },
    {
      type: 'code',
      title: 'Peering takes four steps, and the fourth is forgotten',
      code: [
        '$ aws ec2 create-vpc-peering-connection --vpc-id "$ORDERS_VPC" --peer-vpc-id "$SHARED_VPC" --peer-owner-id 777788889999',
        '# in the account of the shared VPC:',
        '$ aws ec2 accept-vpc-peering-connection --vpc-peering-connection-id "$PCX"',
        '',
        '# a route on each side',
        '$ aws ec2 create-route --route-table-id "$ORDERS_RTB" --destination-cidr-block 10.100.0.0/16 --vpc-peering-connection-id "$PCX"',
        '$ aws ec2 create-route --route-table-id "$SHARED_RTB" --destination-cidr-block 10.0.0.0/16 --vpc-peering-connection-id "$PCX"',
      ].join('\n'),
    },
    {
      type: 'callout',
      tone: 'warn',
      title: 'Peering is not transitive',
      text: 'If orders is peered with shared, and shared with search, then orders still cannot reach search. A peering connection delivers only to addresses **of the VPC at the other end**. No route table changes that. The same rule covers everything attached to the peer: you cannot use its internet gateway, its NAT gateway, its VPN connection or its gateway endpoints. The packet is dropped in silence, so the symptom is a timeout. Full reach among 5 VPCs takes 10 peerings, among 10 VPCs 45.',
    },
    { type: 'heading', text: 'Transit Gateway: a router with several tables' },
    {
      type: 'p',
      text: 'A **transit gateway** is a regional router. VPCs, VPN connections and Direct Connect are plugged in as **attachments**. Now a packet is routed twice: the VPC route table sends it to the transit gateway, and a **transit gateway route table** sends it on. Two words decide everything. An attachment is **associated** with exactly one table, the one that is read for packets coming **from** it. An attachment can **propagate** its addresses into any number of tables, which means that it can be reached **by** whoever uses them.',
    },
    {
      type: 'table',
      head: ['Table', 'Read for packets from', 'Knows the way to', 'Effect'],
      rows: [
        ['prod', 'orders, search', 'orders, search, shared, office', 'Production is connected with itself'],
        ['staging', 'staging', 'shared', 'Staging sees Git, not production'],
        ['shared', 'shared, office', 'all five', 'Replies find their way back'],
      ],
    },
    {
      type: 'sequence',
      title: 'Staging pulls from Git: the reply uses another table',
      actors: ['staging 10.2.11.20', 'Transit gateway', 'shared 10.100.11.20'],
      messages: [
        { from: 0, to: 1, label: 'SYN to 10.100.11.20', note: 'VPC route: 10.0.0.0/8 to the transit gateway' },
        { from: 1, to: 2, label: 'SYN', note: 'table staging: 10.100.0.0/16 is shared' },
        { from: 2, to: 1, label: 'SYN, ACK to 10.2.11.20', note: 'VPC route: 10.0.0.0/8 to the transit gateway' },
        { from: 1, to: 0, label: 'SYN, ACK', note: 'table shared: 10.2.0.0/16 is staging. Without this route the reply dies here.' },
      ],
    },
    {
      type: 'p',
      text: 'By default, a new transit gateway has one table; every attachment is associated with it and propagates into it, so everybody reaches everybody. That is easy and often too open. Segments come from **leaving a route out**: staging is kept away from production because its table does not know production. You can add a static **blackhole** route to say so explicitly. In eu-west-1 an attachment costs $0.05 an hour and traffic $0.02 per GB, list prices at the time of writing. Heavy traffic between two particular VPCs may therefore deserve a direct peering beside the transit gateway; the more specific route wins.',
    },
    { type: 'heading', text: 'When two networks have the same addresses' },
    {
      type: 'p',
      text: 'The company you bought also uses 10.0.0.0/16. Peering refuses to be created. A transit gateway accepts the attachment but does not propagate the range a second time. There are three honest ways out. **Renumber** one side: slow, and the only real cure. **Translate**: a private NAT gateway or the 1:1 NAT of a transit gateway gives one side other addresses. Or notice that you do not need to join two networks at all, only to offer **one service**: that is PrivateLink, below, which does not care about overlap because no routes are exchanged.',
    },
    { type: 'heading', text: 'Private roads to AWS services' },
    {
      type: 'p',
      text: 'S3, Secrets Manager and ECR live outside your VPC, at public addresses. A private instance reaches them through the NAT gateway, which works and charges $0.048 per GB in eu-west-1. **VPC endpoints** are the shorter road, and there are two kinds that share little more than the name.',
    },
    {
      type: 'table',
      head: ['', 'Gateway endpoint', 'Interface endpoint'],
      rows: [
        ['Services', 'S3 and DynamoDB only', 'Most AWS services, and services of other companies'],
        ['What it is', 'A route to a prefix list', 'A network interface with a private address in your subnets'],
        ['What changes', 'The road. Name and public address stay', 'With private DNS, the answer to the name'],
        ['Security group', 'None of its own; the client needs egress to the prefix list', 'Yes: it must allow 443 from the clients'],
        ['From peering, transit gateway, VPN', 'No', 'Yes, by its address or its own DNS name'],
        ['Price in eu-west-1', 'Free', '$0.011 per hour and zone, plus $0.01 per GB'],
      ],
    },
    {
      type: 'code',
      title: 'One of each',
      code: [
        '$ aws ec2 create-vpc-endpoint --vpc-id "$ORDERS_VPC" --vpc-endpoint-type Gateway \\',
        '    --service-name com.amazonaws.eu-west-1.s3 --route-table-ids "$APP_RTB" "$WORKERS_RTB"',
        '',
        '$ aws ec2 create-vpc-endpoint --vpc-id "$ORDERS_VPC" --vpc-endpoint-type Interface \\',
        '    --service-name com.amazonaws.eu-west-1.secretsmanager --private-dns-enabled \\',
        '    --subnet-ids "$SUBNET_A" "$SUBNET_B" --security-group-ids "$ENDPOINT_SG"',
        '',
        '# before and after, from an instance in the VPC',
        '$ dig +short secretsmanager.eu-west-1.amazonaws.com',
        '203.0.113.90',
        '$ dig +short secretsmanager.eu-west-1.amazonaws.com',
        '10.0.21.55',
        '10.0.22.55',
      ].join('\n'),
    },
    {
      type: 'callout',
      tone: 'warn',
      title: 'Private DNS moves everybody at once',
      text: 'With private DNS on, the normal name of the service resolves to the endpoint for **every** client in the VPC, as soon as the endpoint is available. A subnet that the endpoint\'s security group does not allow gets a timeout, although it never asked for an endpoint. List all users of the service first. Private DNS also needs the VPC settings `enableDnsSupport` and `enableDnsHostnames`. The answer is valid in that VPC only: a peered VPC keeps the public answer unless you share a private hosted zone with it.',
    },
    { type: 'heading', text: 'Endpoint policies' },
    {
      type: 'p',
      text: 'An endpoint can carry a policy, and the default allows everything. The policy **grants nothing**: a request still needs its IAM permission, and the endpoint policy can only narrow it. Its best use is against theft. With stolen credentials of **their own** account, an attacker on your instance could copy your data into their bucket; no policy of yours covers that bucket. An endpoint policy that allows only resources of your organization (`aws:ResourceOrgID`) stops it. Two traps. Some AWS services keep files in buckets of their own: ECR stores image layers in `prod-eu-west-1-starport-layer-bucket`, so a strict policy breaks image pulls until you allow reading it. And bucket policies that check `aws:SourceIp` stop matching, because traffic through an endpoint no longer comes from your public address; check `aws:SourceVpce` or `aws:VpcSourceIp` instead.',
    },
    { type: 'heading', text: 'PrivateLink: offer a service, not a network' },
    {
      type: 'p',
      text: 'Interface endpoints are built on **PrivateLink**, and you can be the provider. Put a Network Load Balancer in front of your service, publish it as an endpoint service, and allow the consumer\'s account. The consumer creates an interface endpoint and sees one address in its own subnet. Connections start only on the consumer\'s side, nothing else in your VPC becomes visible, and overlapping ranges do not matter. Use a transit gateway when networks belong together, and PrivateLink when two parties share one service.',
    },
    { type: 'heading', text: 'Into the office' },
    {
      type: 'p',
      text: 'A **Site-to-Site VPN** runs through the internet and is encrypted with IPsec. Each connection has two tunnels that end in different Availability Zones; configure both, because AWS takes one down for maintenance now and then. A tunnel carries up to 1.25 Gbps, or 5 Gbps with the large option on a transit gateway. It is often ready the same day and as steady as the internet is. **Direct Connect** is a physical line from your data center to AWS: steady latency, up to 400 Gbps, cheaper traffic out, and weeks or months until it is installed. It is private but **not encrypted** by default, and one line is one point of failure. The usual pair is Direct Connect with a VPN as the backup.',
    },
    {
      type: 'callout',
      tone: 'tip',
      title: 'Debugging a path between networks',
      text: 'Ask in this order. What address does the name resolve to, **on the machine that has the problem**? Which route in its VPC covers that address? Which table does the transit gateway read for this attachment? Then ask all of it again from the other side, for the reply. Only then look at security groups. Reachability Analyzer follows the same path from the configuration and names the component that stops the packet.',
    },
  ],
  check: [
    {
      question: 'Orders is peered with shared, and shared is peered with search. You add a route for search\'s range to the peering connection in the route table of orders. What happens?',
      options: ['It works if shared has a route to search.', 'It works, but only from search to orders.', 'It works after you allow the traffic in the security groups.', 'Packets are dropped: a peering connection delivers only to addresses of the peer VPC.'],
      answer: 3,
      explanation: 'Peering is never transitive, whatever the route tables and security groups say. Peer orders with search directly, or attach all of them to a transit gateway.',
    },
    {
      question: 'Staging reaches the transit gateway, and its table has a route to shared. Connections still time out. What is the likely cause?',
      options: ['The table of the shared attachment has no route to staging, so replies are dropped.', 'A transit gateway needs a security group.', 'Staging must propagate into its own table.', 'An attachment has to be associated with two tables, one for each direction.'],
      answer: 0,
      explanation: 'The reply is looked up in the table that the **shared** attachment is associated with. Staging must propagate into that table. An attachment is always associated with exactly one table.',
    },
    {
      question: 'You create an interface endpoint for Secrets Manager with private DNS on. Its security group allows the app subnet. What do instances in other subnets of the VPC experience?',
      options: ['Nothing, they keep using the NAT gateway.', 'They time out, because the name now leads them to the endpoint too.', 'They get AccessDenied from the endpoint policy.', 'They fail to resolve the name.'],
      answer: 1,
      explanation: 'Private DNS changes the answer for the whole VPC. The other subnets are sent to an interface whose security group drops their packets. A policy would answer with an error, not with silence.',
    },
    {
      question: 'Which statement about a gateway endpoint for S3 is true?',
      options: ['It gives S3 a private address in your subnet.', 'It can be used from a peered VPC.', 'It is a route to a prefix list, costs nothing, and works only for its own VPC.', 'Its policy can grant access that IAM does not give.'],
      answer: 2,
      explanation: 'The name keeps resolving to public addresses; only the route changes. It cannot be used from outside the VPC, and an endpoint policy only narrows what IAM allows.',
    },
  ],
};
