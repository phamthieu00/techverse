import { L } from '@techverse/i18n';
import { has, type Plan } from '../../model/plan';
import { file, hcl, type ConfigFile } from '../file';
import { SITE } from '../net';
import { atLeastTwo, group, managedGateway, ownGateway, REGION, subnets, TIERS, zones, type Tier } from './ref';

/** The private network, who may talk to whom, and the load balancer. */

const map = (name: string, letters: string[], address: (index: number) => string): string[] => [`${name} = {`, ...letters.map((letter, index) => `  ${letter} = "${address(index)}"`), '}'];

function network(plan: Plan): ConfigFile {
  const text = hcl`
    # modules/shop/network.tf
    locals {
      # servers: ${plan.zones === 1 ? 'one zone' : `${plan.zones} zones`}
      ${map('app', zones(plan), (index) => `10.20.${16 + index * 16}.0/20`)}
      ${plan.zones === 1 && '# load balancers and databases insist on a second zone'}
      ${map('public', atLeastTwo(plan), (index) => `10.20.${index}.0/24`)}
      ${map('data', atLeastTwo(plan), (index) => `10.20.${100 + index}.0/24`)}
    }

    resource "aws_vpc" "shop" {
      cidr_block = "10.20.0.0/16"
      enable_dns_hostnames = true
    }

    resource "aws_subnet" "public" {
      for_each = local.public
      vpc_id = aws_vpc.shop.id
      cidr_block = each.value
      availability_zone = "${REGION}\${each.key}"
    }
    resource "aws_subnet" "app" {
      for_each = local.app
      vpc_id = aws_vpc.shop.id
      cidr_block = each.value
      availability_zone = "${REGION}\${each.key}"
    }
    resource "aws_subnet" "data" {
      for_each = local.data
      vpc_id = aws_vpc.shop.id
      cidr_block = each.value
      availability_zone = "${REGION}\${each.key}"
    }

    resource "aws_db_subnet_group" "shop" {
      subnet_ids = ${subnets('data')}
    }
  `;
  return file('modules/shop/network.tf', 'hcl', text, [
    ['app = {', plan.zones > 1 ? L('One subnet in each zone. A zone is a data centre of its own: when one burns, the servers in the others go on.', 'Mỗi zone một subnet. Mỗi zone là một trung tâm dữ liệu riêng: một nơi cháy thì máy ở nơi khác vẫn chạy.') : L('All servers stand in one zone. If that data centre fails, the shop is gone.', 'Mọi máy chủ nằm trong một zone. Trung tâm dữ liệu đó sập là mất cửa hàng.')],
    ['public = {', L('Only the load balancer and the NAT gateways stand here. They are the only ones with a way in from the Internet.', 'Ở đây chỉ có load balancer và NAT gateway. Chỉ chúng mới có lối vào từ Internet.')],
    ['data = {', L('Databases and caches. These subnets have no route to the Internet at all.', 'Cơ sở dữ liệu và cache. Các subnet này hoàn toàn không có đường ra Internet.')],
    ['a = "10.20.16.0/20"', L('About 4,000 addresses for each zone. A subnet cannot grow later, so it is made large.', 'Mỗi zone khoảng 4.000 địa chỉ. Subnet không nới rộng được về sau nên phải chia rộng từ đầu.')],
  ]);
}

function routes(plan: Plan): ConfigFile {
  const text = hcl`
    # modules/shop/nat.tf: the way out
    resource "aws_internet_gateway" "shop" {
      vpc_id = aws_vpc.shop.id
    }

    resource "aws_route_table" "public" {
      vpc_id = aws_vpc.shop.id
      route {
        cidr_block = "0.0.0.0/0"
        gateway_id = aws_internet_gateway.shop.id
      }
    }
    resource "aws_route_table_association" "public" {
      for_each = aws_subnet.public
      subnet_id = each.value.id
      route_table_id = aws_route_table.public.id
    }

    # one for each zone with servers: ${zones(plan).join(', ')}
    resource "aws_eip" "nat" {
      for_each = local.app
      domain = "vpc"
    }
    resource "aws_nat_gateway" "zone" {
      for_each = local.app
      allocation_id = aws_eip.nat[each.key].id
      subnet_id = aws_subnet.public[each.key].id
    }

    resource "aws_route_table" "app" {
      for_each = local.app
      vpc_id = aws_vpc.shop.id
      route {
        cidr_block = "0.0.0.0/0"
        nat_gateway_id = aws_nat_gateway.zone[each.key].id
      }
    }
    resource "aws_route_table_association" "app" {
      for_each = aws_subnet.app
      subnet_id = each.value.id
      route_table_id = aws_route_table.app[each.key].id
    }

    # traffic to S3 does not have to go through the NAT gateway
    resource "aws_vpc_endpoint" "s3" {
      vpc_id = aws_vpc.shop.id
      service_name = "com.amazonaws.${REGION}.s3"
      route_table_ids = values(aws_route_table.app)[*].id
    }
  `;
  return file('modules/shop/nat.tf', 'hcl', text, [
    ['aws_nat_gateway" "zone"', plan.zones > 1 ? L('One in each zone. If they all shared one, its zone would take the way out of the others with it.', 'Mỗi zone một cái. Nếu dùng chung một cái, zone đó sập là các zone khác cũng mất đường ra.') : L('Servers can call out through it, for example to a payment service. Nobody can call in.', 'Máy chủ gọi ra ngoài qua đây, ví dụ tới dịch vụ thanh toán. Không ai gọi vào được.')],
    ['nat_gateway_id', L('Everything that is not inside the network leaves through the gateway of the same zone. Every gigabyte is charged.', 'Mọi thứ không nằm trong mạng đều đi ra qua gateway cùng zone. Mỗi gigabyte đều tính tiền.')],
    ['aws_vpc_endpoint" "s3"', L('A free shortcut to S3. Without it, every picture would be paid for twice.', 'Lối tắt miễn phí tới S3. Thiếu nó thì mỗi tấm ảnh phải trả tiền thêm một lần ở NAT.')],
  ]);
}

/** Who asks whom: one line for each connection of the design. */
function doors(plan: Plan): [from: Tier, to: Tier, port: number][] {
  const list: [Tier, Tier, number][] = [];
  const own = ownGateway(plan);
  if (has(plan, 'lb')) list.push(own ? ['lb', 'gateway', 8000] : ['lb', 'app', 8080]);
  // Between the gateways and the application stands a second, internal load balancer.
  if (own) list.push(['gateway', 'gateway', 8080], ['gateway', 'app', 8080]);
  for (const from of ['app', 'worker'] as const) {
    if (!has(plan, from)) continue;
    if (has(plan, 'cache')) list.push([from, 'cache', 6379]);
    if (has(plan, 'pooler')) list.push([from, 'pooler', 5432]);
    if (has(plan, 'db') && (!has(plan, 'pooler') || has(plan, 'replica'))) list.push([from, 'db', 5432]);
    if (has(plan, 'search')) list.push([from, 'search', 443]);
  }
  if (own && has(plan, 'cache')) list.push(['gateway', 'cache', 6379]);
  if (has(plan, 'pooler') && has(plan, 'db')) list.push(['pooler', 'db', 5432]);
  return list;
}

function security(plan: Plan): ConfigFile {
  const list = doors(plan);
  const used = new Set<Tier>(['app', ...(has(plan, 'worker') ? (['worker'] as const) : []), ...list.flatMap(([from, to]) => [from, to])]);
  const tiers = TIERS.filter((tier) => used.has(tier));
  const front: Tier = has(plan, 'lb') ? 'lb' : ownGateway(plan) ? 'gateway' : 'app';
  const open = !managedGateway(plan);
  const both = open && !has(plan, 'cdn');
  const port = both ? 'each.key' : !open && front === 'app' ? 8080 : 443;
  const text = hcl`
    # modules/shop/security.tf
    resource "aws_security_group" "tier" {
      for_each = toset([${tiers.map((tier) => `"${tier}"`).join(', ')}])
      name = "shop-\${each.key}"
      vpc_id = aws_vpc.shop.id
    }

    locals {
      # who may talk to whom
      doors = {
        ${list.length > 0 ? list.map(([from, to, port]) => `${from}_${to} = { from = "${from}", to = "${to}", port = ${port} }`) : '# nobody yet: everything runs on one server'}
      }
    }

    resource "aws_vpc_security_group_ingress_rule" "door" {
      for_each = local.doors
      security_group_id = aws_security_group.tier[each.value.to].id
      referenced_security_group_id = aws_security_group.tier[each.value.from].id
      ip_protocol = "tcp"
      from_port = each.value.port
      to_port = each.value.port
    }

    ${
      has(plan, 'cdn') && open
        ? hcl`
            # only CloudFront may knock at the front door
            data "aws_ec2_managed_prefix_list" "cloudfront" {
              name = "com.amazonaws.global.cloudfront.origin-facing"
            }
          `
        : `# the front door${open ? ', open to everybody' : ': API Gateway comes in through its VPC link'}`
    }
    resource "aws_vpc_security_group_ingress_rule" "front" {
      ${both && 'for_each = toset(["80", "443"])'}
      security_group_id = ${group(front)}
      ${!open ? 'cidr_ipv4 = aws_vpc.shop.cidr_block' : has(plan, 'cdn') ? 'prefix_list_id = data.aws_ec2_managed_prefix_list.cloudfront.id' : 'cidr_ipv4 = "0.0.0.0/0"'}
      ip_protocol = "tcp"
      from_port = ${port}
      to_port = ${port}
    }

    resource "aws_vpc_security_group_egress_rule" "out" {
      for_each = aws_security_group.tier
      security_group_id = each.value.id
      ip_protocol = "-1"
      cidr_ipv4 = "0.0.0.0/0"
    }
  `;
  return file('modules/shop/security.tf', 'hcl', text, [
    ['referenced_security_group_id', L('The rule names a group, not addresses. A new server joins the group and is allowed at once.', 'Luật nhắc tới một nhóm, không phải địa chỉ. Máy mới vào nhóm là được phép ngay.')],
    list.length > 0 && [`${list[0][0]}_${list[0][1]} =`, L('One line for each connection of the design. What is not here is not possible.', 'Mỗi kết nối trong thiết kế là một dòng. Không có ở đây thì không kết nối được.')],
    [
      'ingress_rule" "front"',
      has(plan, 'cdn') && open
        ? L('Only the addresses of CloudFront may come in. Nobody gets around the CDN and the filter.', 'Chỉ địa chỉ của CloudFront được vào. Không ai đi vòng qua CDN và bộ lọc được.')
        : L('The only group that lets in requests from outside.', 'Nhóm duy nhất nhận request từ bên ngoài.'),
    ],
    ['egress_rule" "out"', L('Servers may call out. In a stricter network, this is limited as well.', 'Máy chủ được gọi ra ngoài. Mạng nghiêm ngặt hơn thì phần này cũng bị giới hạn.')],
  ]);
}

export const firewall = (plan: Plan): ConfigFile[] => [network(plan), routes(plan), security(plan)];

export function lb(plan: Plan): ConfigFile[] {
  const own = ownGateway(plan);
  const inside = managedGateway(plan);
  const cluster = has(plan, 'cluster') && !own;
  const target = own ? 'gateway' : 'app';
  const text = hcl`
    # modules/shop/alb.tf
    resource "aws_lb" "web" {
      name = "shop-web"
      load_balancer_type = "application"
      ${inside && '# API Gateway stands in front, so this one needs no public address'}
      internal = ${inside}
      security_groups = [${group('lb')}]
      subnets = ${subnets('public')}
      drop_invalid_header_fields = true
      enable_deletion_protection = true
    }

    resource "aws_lb_target_group" "${target}" {
      name = "shop-${target}"
      vpc_id = aws_vpc.shop.id
      port = ${own ? 8000 : 8080}
      protocol = "HTTP"
      target_type = "${cluster ? 'ip' : 'instance'}"
      deregistration_delay = 30
      load_balancing_algorithm_type = "least_outstanding_requests"

      health_check {
        path = "${own ? '/status/ready' : '/healthz'}"
        ${own && 'port = 8100'}
        interval = 10
        timeout = 3
        healthy_threshold = 2
        unhealthy_threshold = 3
        matcher = "200"
      }
    }

    resource "aws_lb_listener" "https" {
      load_balancer_arn = aws_lb.web.arn
      port = 443
      protocol = "HTTPS"
      ssl_policy = "ELBSecurityPolicy-TLS13-1-2-2021-06"
      certificate_arn = aws_acm_certificate.site.arn

      default_action {
        type = "forward"
        target_group_arn = aws_lb_target_group.${target}.arn
      }
    }
    ${!inside && !has(plan, 'cdn') && ['', 'resource "aws_lb_listener" "http" {', '  load_balancer_arn = aws_lb.web.arn', '  port = 80', '  protocol = "HTTP"', '  default_action {', '    type = "redirect"', '    redirect {', '      protocol = "HTTPS"', '      port = "443"', '      status_code = "HTTP_301"', '    }', '  }', '}']}
  `;
  const files = [
    file('modules/shop/alb.tf', 'hcl', text, [
      ['subnets = values', L(`The load balancer stands in ${plan.zones === 3 ? 'all three zones' : 'two zones'}. AWS adds capacity by itself when more requests come.`, `Load balancer có mặt ở ${plan.zones === 3 ? 'cả ba' : 'hai'} zone. Request nhiều lên thì AWS tự thêm sức cho nó.`)],
      ['health_check {', L('Every ten seconds each target is asked how it is. After three wrong answers it gets no more requests.', 'Cứ mười giây mỗi máy đích được hỏi thăm một lần. Sai ba lần liền thì không nhận request nữa.')],
      ['deregistration_delay', L('A server that leaves may finish its open requests for 30 seconds.', 'Máy sắp rời đi có 30 giây để làm nốt các request đang dở.')],
      ['least_outstanding_requests', L('The next request goes to the server with the fewest open ones.', 'Request tiếp theo tới máy đang có ít request dở dang nhất.')],
      ['certificate_arn', L(`TLS ends here with the certificate for ${SITE}. AWS renews it by itself.`, `TLS kết thúc ở đây, với chứng chỉ của ${SITE}. AWS tự gia hạn.`)],
    ]),
  ];
  if (cluster) files.push(binding());
  return files;
}

/** Pods come and go; this object keeps the target group up to date. */
function binding(): ConfigFile {
  const text = [
    '# k8s/shop/target-group-binding.yaml',
    '# Read by the AWS Load Balancer Controller, which runs in the cluster.',
    'apiVersion: elbv2.k8s.aws/v1beta1',
    'kind: TargetGroupBinding',
    'metadata:',
    '  name: shop',
    '  namespace: shop',
    'spec:',
    '  serviceRef:',
    '    name: shop',
    '    port: 80',
    '  targetType: ip',
    '  # output "target_group_arn" of the Terraform module',
    '  targetGroupARN: ${TARGET_GROUP_ARN}',
  ].join('\n');
  return file('k8s/shop/target-group-binding.yaml', 'yaml', text, [
    ['serviceRef', L('All ready pods of this service are entered into the target group of the load balancer.', 'Mọi pod sẵn sàng của service này được ghi vào target group của load balancer.')],
    ['targetType: ip', L('The load balancer talks to the pod itself, not to the machine it runs on.', 'Load balancer nói chuyện thẳng với pod, không phải với máy chứa pod.')],
    ['kind: TargetGroupBinding', L('Terraform owns the load balancer, Kubernetes only the list behind it. So neither changes the work of the other.', 'Terraform quản lý load balancer, Kubernetes chỉ quản lý danh sách phía sau. Nhờ vậy không bên nào sửa việc của bên kia.')],
  ]);
}
