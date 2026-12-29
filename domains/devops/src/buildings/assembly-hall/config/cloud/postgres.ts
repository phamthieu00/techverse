import { L } from '@techverse/i18n';
import { has, type Plan } from '../../model/plan';
import { file, hcl, rows, upTo, type ConfigFile } from '../file';
import { cores, count, dbCores, dbLimit, instance, memory, num, room, shards, SITE } from '../net';
import { database, each, group, REGION, zones } from './ref';

/** RDS for PostgreSQL: the primary, its standby in another zone, and the read replicas. */

export function db(plan: Plan): ConfigFile[] {
  const total = shards(plan, 'db');
  const standby = plan.parts.db?.standby === true;
  const kept = has(plan, 'backup') ? 14 : 1;
  const large = cores(plan, 'db') >= 32;
  const text = hcl`
    # modules/shop/database.tf
    ${total > 1 && ['# The customer number decides on which shard an order lies.', 'locals {', `  shards = toset([${upTo(total).map((n) => `"${n}"`).join(', ')}])`, '}', '']}
    resource "aws_db_instance" "shop" {
      ${each(plan)}
      identifier = "shop${total > 1 ? '-${each.key}' : ''}"
      engine = "postgres"
      engine_version = "17"
      instance_class = "${instance(plan, 'db')}"
      parameter_group_name = aws_db_parameter_group.shop.name

      storage_type = "gp3"
      allocated_storage = ${large ? 1000 : 400}
      max_allocated_storage = ${large ? 8000 : 2000}
      storage_encrypted = true
      ${has(plan, 'secrets') && 'kms_key_id = aws_kms_key.shop.arn'}

      db_name = "shop"
      username = "postgres"
      manage_master_user_password = true
      iam_database_authentication_enabled = true

      multi_az = ${standby}
      db_subnet_group_name = aws_db_subnet_group.shop.name
      vpc_security_group_ids = [${group('db')}]
      publicly_accessible = false

      backup_retention_period = ${kept}
      backup_window = "18:00-19:00"
      maintenance_window = "sun:19:00-sun:20:00"
      deletion_protection = true
      final_snapshot_identifier = "shop${total > 1 ? '-${each.key}' : ''}-final"
      performance_insights_enabled = true
      ${has(plan, 'backup') && 'tags = { backup = "nightly" }'}
    }
  `;
  const limit = dbLimit(plan);
  const parameters = hcl`
    # modules/shop/database-parameters.tf
    resource "aws_db_parameter_group" "shop" {
      name_prefix = "shop-"
      family = "postgres17"

      parameter {
        name = "max_connections"
        value = "${limit}"
        apply_method = "pending-reboot"
      }
      # In pages of 8 kB: a quarter of the ${memory(plan, 'db')} GB
      parameter {
        name = "shared_buffers"
        value = "{DBInstanceClassMemory/32768}"
        apply_method = "pending-reboot"
      }
      parameter {
        name = "random_page_cost"
        value = "1.1"
      }
      parameter {
        name = "idle_in_transaction_session_timeout"
        value = "30000"
      }
      parameter {
        name = "log_min_duration_statement"
        value = "500"
      }

      lifecycle {
        create_before_destroy = true
      }
    }
  `;
  return [
    file('modules/shop/database.tf', 'hcl', text, [
      ['instance_class', L(`${dbCores(plan)} vCPU and ${memory(plan, 'db')} GB of memory. A larger one means a short interruption.`, `${dbCores(plan)} vCPU và ${memory(plan, 'db')} GB bộ nhớ. Đổi sang cỡ lớn hơn thì bị gián đoạn một lúc.`)],
      ['multi_az', standby ? L('A second machine in another zone has every order as well. It takes over within one or two minutes and answers no reads before that.', 'Một máy thứ hai ở zone khác cũng có mọi đơn hàng. Nó tiếp quản trong một hai phút, và trước đó không trả lời lượt đọc nào.') : L('There is one machine. If it fails, AWS has to start another one and attach the disk. That takes many minutes.', 'Chỉ có một máy. Nó hỏng thì AWS phải khởi động máy khác rồi gắn lại ổ đĩa, mất nhiều phút.')],
      ['manage_master_user_password', L('AWS invents the password, keeps it in Secrets Manager and changes it every week. Nobody has to type it.', 'AWS tự tạo mật khẩu, cất trong Secrets Manager và đổi mỗi tuần. Không ai phải gõ nó.')],
      ['backup_retention_period', kept > 1 ? L('For 14 days you can go back to any minute.', 'Trong 14 ngày, bạn quay lại được bất kỳ phút nào.') : L('Only one day. A mistake from Friday can no longer be undone on Monday.', 'Chỉ một ngày. Lỗi của thứ Sáu thì tới thứ Hai không còn cứu được.')],
      ['deletion_protection', L('A "terraform destroy" in the wrong window does not take the orders along.', 'Lỡ gõ "terraform destroy" nhầm cửa sổ thì đơn hàng vẫn còn.')],
      total > 1 && ['shards =', L(`${total} databases, each with a part of the customers. The application has to know which one to ask.`, `${total} cơ sở dữ liệu, mỗi cái giữ một phần khách hàng. Ứng dụng phải biết hỏi cái nào.`)],
    ]),
    file('modules/shop/database-parameters.tf', 'hcl', parameters, [
      [`value        = "${limit}"`, L(`Connection number ${num(limit + 1).en} is refused: too many clients already. Every connection costs memory, also an idle one.`, `Kết nối thứ ${num(limit + 1).vi} sẽ bị từ chối: too many clients already. Kết nối nào cũng tốn bộ nhớ, kể cả khi để không.`)],
      ['pending-reboot', L('Some values only change with a restart. Terraform notes them, the next restart applies them.', 'Vài giá trị chỉ đổi khi khởi động lại. Terraform ghi sẵn, lần khởi động sau mới có hiệu lực.')],
      ['name  = "idle_in_transaction_session_timeout"', L('Whoever opens a transaction and forgets it is thrown out after 30 seconds. Otherwise it blocks others.', 'Ai mở transaction rồi bỏ quên thì bị ngắt sau 30 giây. Nếu không, nó chặn người khác.')],
      ['name  = "log_min_duration_statement"', L('Queries slower than half a second end up in the log.', 'Truy vấn chậm hơn nửa giây được ghi vào log.')],
    ]),
  ];
}

export function replica(plan: Plan): ConfigFile[] {
  const copies = count(plan, 'replica');
  const total = shards(plan, 'db');
  const letters = zones(plan);
  const text = hcl`
    # modules/shop/replicas.tf${total > 1 ? `: shard 1 of ${total}, the others look the same` : ''}
    locals {
      # which replica stands in which zone
      replicas = {
        ${rows(copies, (n) => `read${n} = "${REGION}${letters[room(plan, n) - 1]}"`)}
      }
    }

    resource "aws_db_instance" "replica" {
      for_each = local.replicas
      identifier = "shop-\${each.key}"
      replicate_source_db = ${database(plan, 'identifier')}
      instance_class = "${instance(plan, 'replica')}"
      availability_zone = each.value

      storage_type = "gp3"
      storage_encrypted = true
      parameter_group_name = aws_db_parameter_group.shop.name
      vpc_security_group_ids = [${group('db')}]
      performance_insights_enabled = true
      skip_final_snapshot = true
    }

    # One name for all of them: DNS gives out one after the other.
    resource "aws_route53_record" "read" {
      for_each = aws_db_instance.replica
      zone_id = aws_route53_zone.internal.zone_id
      name = "db-read.internal.${SITE}"
      type = "CNAME"
      ttl = 5
      records = [each.value.address]
      set_identifier = each.key

      weighted_routing_policy {
        weight = 10
      }
    }

    resource "aws_cloudwatch_metric_alarm" "lag" {
      for_each = aws_db_instance.replica
      alarm_name = "shop-\${each.key}-behind"
      namespace = "AWS/RDS"
      metric_name = "ReplicaLag"
      dimensions = { DBInstanceIdentifier = each.value.identifier }
      statistic = "Average"
      comparison_operator = "GreaterThanThreshold"
      threshold = 10
      period = 60
      evaluation_periods = 3
      ${has(plan, 'monitoring') && 'alarm_actions = [aws_sns_topic.team.arn]'}
    }
  `;
  return [
    file('modules/shop/replicas.tf', 'hcl', text, [
      ['read1 = ', L('One line for each replica, with its zone. A new line is a new replica within the hour.', 'Mỗi replica một dòng, kèm zone của nó. Thêm một dòng là có replica mới trong chưa đầy một giờ.')],
      ['replicate_source_db', L('The replica gets every change of this database, a moment later. It does not help with writes.', 'Replica nhận mọi thay đổi của cơ sở dữ liệu này, chậm một nhịp. Nó không giúp gì cho việc ghi.')],
      ['db-read.internal', L('The application asks for this name when it only wants to read. It has to decide by itself which queries may do that.', 'Ứng dụng dùng tên này khi chỉ cần đọc. Nó phải tự quyết định truy vấn nào được phép.')],
      ['metric_name         = "ReplicaLag"', L('How many seconds a replica is behind. More than ten for three minutes, and somebody should look.', 'Replica đang chậm bao nhiêu giây. Quá mười giây trong ba phút thì nên có người xem.')],
      ['ttl     = 5', L('After five seconds the name is looked up again. That spreads connections, not single queries.', 'Sau năm giây tên được hỏi lại. Cách này chia kết nối, không chia từng truy vấn.')],
    ]),
  ];
}
