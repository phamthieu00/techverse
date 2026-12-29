import { L } from '@techverse/i18n';
import { sizeOf } from '../../model/parts';
import { has, type Plan } from '../../model/plan';
import { file, hcl, type ConfigFile } from '../file';
import { cores, count, instance, most, shards, SITE } from '../net';
import { managedGateway, REGION, SECOND_REGION } from './ref';

/** The second region: the same code once more, and a switch in the DNS. */

export function dr(plan: Plan): ConfigFile[] {
  const kind = sizeOf(plan, 'dr').id;
  const active = kind === 'active';
  const total = shards(plan, 'db');
  const least = kind === 'pilot' ? 0 : active ? count(plan, 'app') : Math.max(1, Math.ceil(count(plan, 'app') * 0.25));
  const db = has(plan, 'db');
  const files = has(plan, 'storage');
  const text = hcl`
    # live/second-region.tf
    # The same module as in the first region, with other numbers.
    module "second" {
      source = "../modules/shop"
      region = "${SECOND_REGION}"
      zones = 2

      app_instance_type = "${instance(plan, 'app')}"
      app_min = ${least}
      app_max = ${Math.max(most(plan, 'app'), 1)}
    }

    ${
      db
        ? hcl`
            # follows the database of the first region over the network of AWS
            resource "aws_db_instance" "second" {
              region = "${SECOND_REGION}"
              identifier = "shop-second"
              ${total > 1 && `# shard 1 of ${total}, one of these for each`}
              replicate_source_db = module.first.${total > 1 ? 'database_arns["1"]' : 'database_arn'}
              instance_class = "${instance(plan, 'db')}"
              kms_key_id = module.second.kms_key_arn
              db_subnet_group_name = module.second.db_subnet_group_name
              storage_encrypted = true
              multi_az = ${active}
              backup_retention_period = 7
              skip_final_snapshot = true
            }
          `
        : '# The database still runs on the application server, so there is nothing that could be copied all the time.'
    }
    ${
      files &&
      hcl`

        resource "aws_s3_bucket_replication_configuration" "files" {
          bucket = module.first.files_bucket
          role = aws_iam_role.replication.arn
          rule {
            id = "everything"
            status = "Enabled"
            destination {
              bucket = module.second.files_bucket_arn
            }
          }
        }
      `
    }
  `;
  const name = has(plan, 'cdn') ? `origin.${SITE}` : SITE;
  // A door that only knows CloudFront would leave the health checks standing outside.
  const closed = has(plan, 'cdn') && !managedGateway(plan);
  const failover = hcl`
    # live/failover.tf
    resource "aws_route53_health_check" "region" {
      for_each = toset([${active ? '"first", "second"' : '"first"'}])
      type = "HTTPS"
      fqdn = "\${each.key}.${SITE}"
      port = 443
      resource_path = "/healthz"
      request_interval = 10
      failure_threshold = 3
    }

    # ${active ? 'names' : 'a name'} that only the health checks ask for
    resource "aws_route53_record" "check" {
      for_each = { first = module.first${active ? ', second = module.second' : ''} }
      zone_id = module.first.dns_zone_id
      name = "\${each.key}.${SITE}"
      type = "A"
      alias {
        name = each.value.entrance_dns_name
        zone_id = each.value.entrance_zone_id
        evaluate_target_health = false
      }
    }
    ${
      closed &&
      hcl`

        # The front door only knows CloudFront. Let the health checks in, too.
        data "aws_ec2_managed_prefix_list" "checks" {
          name = "com.amazonaws.${REGION}.route53-healthchecks"
        }
        resource "aws_vpc_security_group_ingress_rule" "checks" {
          security_group_id = module.first.entrance_security_group_id
          prefix_list_id = data.aws_ec2_managed_prefix_list.checks.id
          ip_protocol = "tcp"
          from_port = 443
          to_port = 443
        }
      `
    }

    # the partner of this record is in dns.tf
    resource "aws_route53_record" "second" {
      zone_id = module.first.dns_zone_id
      name = "${name}"
      type = "A"
      set_identifier = "second-region"
      ${active && 'health_check_id = aws_route53_health_check.region["second"].id'}

      ${active ? `latency_routing_policy {\n  region = "${SECOND_REGION}"\n}` : 'failover_routing_policy {\n  type = "SECONDARY"\n}'}

      alias {
        name = module.second.entrance_dns_name
        zone_id = module.second.entrance_zone_id
        evaluate_target_health = true
      }
    }
  `;
  return [
    file('live/second-region.tf', 'hcl', text, [
      ['source', L('The whole infrastructure is code, so a second region is one more call with other numbers.', 'Toàn bộ hạ tầng là mã nguồn, nên region thứ hai chỉ là gọi thêm một lần với số khác.')],
      [
        'app_min',
        kind === 'pilot'
          ? L('No servers run there. They are started only when the first region is lost, and that takes its time.', 'Ở đó không có máy nào chạy. Chỉ khi mất region thứ nhất mới khởi động, nên sẽ mất một lúc.')
          : active
            ? L('As many as in the first region. Both serve customers every day, so you know that both work.', 'Bằng số máy ở region thứ nhất. Cả hai phục vụ khách hằng ngày, nên bạn biết chắc cả hai đều chạy.')
            : L(`A quarter of the servers (${cores(plan, 'app')} vCPU each). They hold the fort until the autoscaler has caught up.`, `Một phần tư số máy (mỗi máy ${cores(plan, 'app')} vCPU). Chúng cầm cự cho tới khi autoscaler đuổi kịp.`),
      ],
      db
        ? ['replicate_source_db', L('Every order arrives here about a second later. In an emergency this copy is promoted, and that is a decision for a person.', 'Mỗi đơn hàng tới đây trễ khoảng một giây. Khi khẩn cấp, bản sao này được nâng lên làm primary, và việc đó phải do con người quyết định.')]
        : ['The database still runs', L('Without a database of its own, only the last backup can be restored here. The orders since then are lost.', 'Chưa có cơ sở dữ liệu riêng thì ở đây chỉ khôi phục được bản sao lưu gần nhất. Các đơn hàng sau đó mất hết.')],
      files && ['aws_s3_bucket_replication_configuration', L('New files are copied to the other region within minutes. Old ones have to be copied once by hand.', 'File mới được chép sang region kia trong vài phút. File cũ thì phải tự chép một lần.')],
    ]),
    file('live/failover.tf', 'hcl', failover, [
      ['failure_threshold', L('Three failed checks, ten seconds apart, from many places in the world. So half a minute passes before anything happens.', 'Ba lần kiểm tra hỏng, cách nhau mười giây, từ nhiều nơi trên thế giới. Vậy là nửa phút trôi qua mới có chuyển động.')],
      active
        ? ['latency_routing_policy', L('Every visitor goes to the region that answers them faster. If one fails, everybody goes to the other.', 'Mỗi khách được đưa tới region trả lời nhanh hơn. Một bên hỏng thì mọi người sang bên kia.')]
        : ['type = "SECONDARY"', L('This answer is only given when the first region is not healthy.', 'Câu trả lời này chỉ được đưa ra khi region thứ nhất không khoẻ.')],
      closed && ['route53-healthchecks', L('Without this rule the checks always fail, and everybody is sent to the second region. The two lists together are longer than a group may be by default, so ask AWS for a higher limit first.', 'Thiếu luật này thì health check luôn hỏng, và mọi khách bị đưa sang region thứ hai. Hai danh sách cộng lại dài hơn mức mặc định của một nhóm, nên hãy xin AWS nâng hạn mức trước.')],
      ['resource_path', L('This page should also ask the database. A web server that only says hello proves nothing.', 'Trang này nên hỏi thử cả cơ sở dữ liệu. Web server chỉ biết chào thì chưa chứng minh được gì.')],
    ]),
  ];
}
