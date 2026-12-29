import { L } from '@techverse/i18n';
import { sizeOf } from '../../model/parts';
import { has, type Plan } from '../../model/plan';
import { index } from '../common/search';
import { file, hcl, type ConfigFile } from '../file';
import { clients, count, cores, dbLimit, instance, memory, num, shards } from '../net';
import { each, group, subnets } from './ref';

/** Everything that keeps data, except PostgreSQL itself. */

export function cache(plan: Plan): ConfigFile[] {
  const total = shards(plan, 'cache');
  const several = total > 1;
  const standby = plan.parts.cache?.standby === true;
  const hits = Math.round((sizeOf(plan, 'cache').hits ?? 0) * 100);
  const text = hcl`
    # modules/shop/cache.tf
    resource "aws_elasticache_subnet_group" "cache" {
      name = "shop-cache"
      subnet_ids = ${subnets('data')}
    }

    resource "aws_elasticache_parameter_group" "cache" {
      name = "shop-cache"
      family = "redis7"
      ${several && 'parameter {\n  name = "cluster-enabled"\n  value = "yes"\n}'}
      parameter {
        name = "maxmemory-policy"
        value = "allkeys-lfu"
      }
    }

    resource "aws_elasticache_replication_group" "cache" {
      replication_group_id = "shop-cache"
      description = "Answers that many people ask for"
      engine = "redis"
      engine_version = "7.1"
      node_type = "${instance(plan, 'cache')}"
      port = 6379
      parameter_group_name = aws_elasticache_parameter_group.cache.name
      subnet_group_name = aws_elasticache_subnet_group.cache.name
      security_group_ids = [${group('cache')}]

      ${several ? [`num_node_groups = ${total}`, `replicas_per_node_group = ${standby ? 1 : 0}`] : `num_cache_clusters = ${standby ? 2 : 1}`}
      automatic_failover_enabled = ${several || standby}
      multi_az_enabled = ${standby && plan.zones > 1}

      at_rest_encryption_enabled = true
      transit_encryption_enabled = true
      snapshot_retention_limit = 0
      maintenance_window = "mon:19:00-mon:20:00"
    }
  `;
  return [
    file('modules/shop/cache.tf', 'hcl', text, [
      ['node_type', L(`${memory(plan, 'cache')} GB of memory. With that, about ${hits} of 100 reads end here.`, `${memory(plan, 'cache')} GB bộ nhớ. Với cỡ này, khoảng ${hits} trên 100 lượt đọc dừng lại ở đây.`)],
      several
        ? ['num_node_groups', L(`${total} shards. The key decides on which one a value lies, and the client library knows the way.`, `${total} shard. Key quyết định giá trị nằm ở shard nào, thư viện client tự biết đường.`)]
        : ['num_cache_clusters', standby ? L('Two nodes: one works, one follows.', 'Hai node: một làm việc, một bám theo.') : L('A single node. If it fails, the cache is empty for some minutes and the database gets every read.', 'Chỉ một node. Nó hỏng thì cache trống trong vài phút và cơ sở dữ liệu gánh mọi lượt đọc.')],
      standby
        ? ['automatic_failover_enabled', L('If the primary dies, the copy takes over within about a minute. The name stays the same.', 'Primary chết thì bản sao lên thay trong khoảng một phút. Tên kết nối giữ nguyên.')]
        : ['snapshot_retention_limit', L('No snapshots: everything in here can be read from the database again.', 'Không chụp snapshot: mọi thứ ở đây đều đọc lại được từ cơ sở dữ liệu.')],
      ['value = "allkeys-lfu"', L('When the memory is full, the keys used least often go first.', 'Khi đầy bộ nhớ, key ít được dùng nhất bị bỏ trước.')],
      ['transit_encryption_enabled', L('Encrypted on the way as well. The application has to connect with TLS.', 'Mã hoá cả trên đường truyền. Ứng dụng phải kết nối bằng TLS.')],
    ]),
  ];
}

export function pooler(plan: Plan): ConfigFile[] {
  const several = shards(plan, 'db') > 1;
  const db = has(plan, 'db');
  const key = several ? '[each.key]' : '';
  const text = hcl`
    # modules/shop/proxy.tf
    resource "aws_db_proxy" "shop" {
      ${each(plan)}
      name = "shop${several ? '-${each.key}' : ''}"
      engine_family = "POSTGRESQL"
      role_arn = aws_iam_role.db_proxy.arn
      vpc_subnet_ids = ${subnets('data')}
      vpc_security_group_ids = [${group('pooler')}]
      require_tls = true
      idle_client_timeout = 1800

      auth {
        auth_scheme = "SECRETS"
        iam_auth = "REQUIRED"
        secret_arn = aws_secretsmanager_secret.db_app.arn
      }
    }

    resource "aws_db_proxy_default_target_group" "shop" {
      ${each(plan)}
      db_proxy_name = aws_db_proxy.shop${key}.name

      connection_pool_config {
        max_connections_percent = 80
        max_idle_connections_percent = 20
        connection_borrow_timeout = 10
      }
    }

    ${!db && '# There is no database service yet that the proxy could stand in front of.'}
    resource "aws_db_proxy_target" "shop" {
      ${each(plan)}
      db_proxy_name = aws_db_proxy.shop${key}.name
      target_group_name = aws_db_proxy_default_target_group.shop${key}.name
      db_instance_identifier = ${db ? `aws_db_instance.shop${key}.identifier` : 'var.db_instance_identifier'}
    }
  `;
  const limit = dbLimit(plan);
  return [
    file('modules/shop/proxy.tf', 'hcl', text, [
      ['max_connections_percent', L(`The proxy may use 80 percent of the ${num(limit).en} connections of the database. The application may open ${num(clients(plan)).en} and more to the proxy.`, `Proxy được dùng 80 phần trăm trong ${num(limit).vi} kết nối của cơ sở dữ liệu. Ứng dụng có thể mở ${num(clients(plan)).vi} kết nối hoặc hơn tới proxy.`)],
      ['connection_borrow_timeout', L('Who gets no connection within ten seconds receives an error, instead of waiting forever.', 'Chờ mười giây không có kết nối thì nhận lỗi, không chờ mãi.')],
      ['iam_auth', L('The application proves who it is with its role. It does not know the password of the database.', 'Ứng dụng chứng minh danh tính bằng role. Nó không hề biết mật khẩu của cơ sở dữ liệu.')],
      ['db_instance_identifier', L('During a failover, the proxy holds the connections of the application and continues on the new machine.', 'Khi failover, proxy giữ kết nối của ứng dụng rồi chạy tiếp trên máy mới.')],
    ]),
  ];
}

export function search(plan: Plan): ConfigFile[] {
  const nodes = count(plan, 'search');
  const spread = plan.zones >= 3 && nodes >= 3 ? 3 : plan.zones >= 2 && nodes % 2 === 0 ? 2 : 1;
  const managers = nodes >= 3;
  const text = hcl`
    # modules/shop/search.tf
    resource "aws_opensearch_domain" "catalogue" {
      domain_name = "shop-catalogue"
      engine_version = "OpenSearch_3.5"

      cluster_config {
        instance_type = "${instance(plan, 'search')}"
        instance_count = ${nodes}
        ${managers && ['', 'dedicated_master_enabled = true', 'dedicated_master_type = "m7g.large.search"', 'dedicated_master_count = 3', '']}
        ${spread === 1 && plan.zones > 1 && `# ${nodes === 1 ? 'one node' : `${nodes} nodes`} cannot be split evenly over two zones`}
        zone_awareness_enabled = ${spread > 1}
        ${spread > 1 && ['zone_awareness_config {', `  availability_zone_count = ${spread}`, '}']}
      }

      ebs_options {
        ebs_enabled = true
        volume_type = "gp3"
        volume_size = ${cores(plan, 'search') >= 16 ? 500 : 200}
      }

      vpc_options {
        subnet_ids = slice(${subnets('data')}, 0, ${spread})
        security_group_ids = [${group('search')}]
      }

      encrypt_at_rest {
        enabled = true
      }
      node_to_node_encryption {
        enabled = true
      }
      domain_endpoint_options {
        enforce_https = true
        tls_security_policy = "Policy-Min-TLS-1-2-PFS-2023-10"
      }
    }
  `;
  return [
    file('modules/shop/search.tf', 'hcl', text, [
      ['instance_count', L(`${nodes === 1 ? 'One data node' : `${nodes} data nodes`} with ${cores(plan, 'search')} vCPU each. They share the pieces of the index.`, `${nodes} node dữ liệu, mỗi node ${cores(plan, 'search')} vCPU. Chúng chia nhau các phần của chỉ mục.`)],
      managers && ['dedicated_master_count', L('Three small nodes that only keep the cluster together. A heavy search cannot disturb them.', 'Ba node nhỏ chỉ lo điều phối cluster. Tìm kiếm nặng không làm phiền được chúng.')],
      ['zone_awareness_enabled', spread > 1 ? L(`The nodes stand in ${spread} zones, and a shard never lies in the same zone as its copy.`, `Các node nằm ở ${spread} zone, và một shard không bao giờ cùng zone với bản sao của nó.`) : L('All nodes stand in one zone. If it fails, there is no search.', 'Mọi node nằm trong một zone. Zone đó sập là mất tìm kiếm.')],
      ['volume_size', L('Gigabytes for each node. Leave a quarter free, because the index is rewritten again and again in the background.', 'Số gigabyte cho mỗi node. Hãy để trống một phần tư, vì chỉ mục liên tục được ghi lại ở phía sau.')],
      ['enforce_https', L('No unencrypted requests, also inside the network.', 'Không nhận request không mã hoá, kể cả trong mạng nội bộ.')],
    ]),
    index(plan),
  ];
}

export function queue(plan: Plan): ConfigFile[] {
  const text = hcl`
    # modules/shop/queue.tf
    resource "aws_sqs_queue" "jobs" {
      name = "shop-jobs"
      visibility_timeout_seconds = 120
      receive_wait_time_seconds = 20
      message_retention_seconds = 345600 # 4 days
      sqs_managed_sse_enabled = true

      redrive_policy = jsonencode({
        deadLetterTargetArn = aws_sqs_queue.jobs_failed.arn
        maxReceiveCount = 5
      })
    }

    resource "aws_sqs_queue" "jobs_failed" {
      name = "shop-jobs-failed"
      message_retention_seconds = 1209600 # 14 days
      sqs_managed_sse_enabled = true
    }

    resource "aws_sqs_queue_redrive_allow_policy" "jobs_failed" {
      queue_url = aws_sqs_queue.jobs_failed.id
      redrive_allow_policy = jsonencode({
        redrivePermission = "byQueue"
        sourceQueueArns = [aws_sqs_queue.jobs.arn]
      })
    }

    # one failed job is enough to have a look
    resource "aws_cloudwatch_metric_alarm" "jobs_failed" {
      alarm_name = "shop-jobs-failed"
      namespace = "AWS/SQS"
      metric_name = "ApproximateNumberOfMessagesVisible"
      dimensions = { QueueName = aws_sqs_queue.jobs_failed.name }
      statistic = "Maximum"
      comparison_operator = "GreaterThanThreshold"
      threshold = 0
      period = 300
      evaluation_periods = 1
      ${has(plan, 'monitoring') && 'alarm_actions = [aws_sns_topic.team.arn]'}
    }
  `;
  return [
    file('modules/shop/queue.tf', 'hcl', text, [
      ['visibility_timeout_seconds', L('A message that a worker has taken is hidden for two minutes. If the worker dies, it appears again. It must take longer than the longest job.', 'Thông điệp đã có worker lấy thì bị ẩn hai phút. Worker chết thì nó hiện lại. Thời gian này phải dài hơn việc lâu nhất.')],
      ['maxReceiveCount', L('After five failed attempts the message moves to the second queue. So one broken job does not come back forever.', 'Thử năm lần không xong thì thông điệp chuyển sang hàng đợi thứ hai. Nhờ vậy một việc hỏng không quay lại mãi.')],
      ['receive_wait_time_seconds', L('Workers wait up to 20 seconds for something to arrive. That saves many empty, paid requests.', 'Worker chờ tối đa 20 giây để có việc tới. Nhờ vậy đỡ tốn nhiều request rỗng mà vẫn bị tính tiền.')],
      ['message_retention_seconds  = 345600', L('What nobody has fetched after four days is gone. That is the time to repair the workers.', 'Sau bốn ngày không ai lấy thì mất. Đó là khoảng thời gian để sửa worker.')],
      ['threshold', L('Somebody looks as soon as a single job has failed for good. Behind it is a customer without an invoice.', 'Chỉ một việc hỏng hẳn là có người xem ngay. Sau nó là một khách chưa nhận được hoá đơn.')],
    ]),
  ];
}

export function storage(plan: Plan): ConfigFile[] {
  const cdn = has(plan, 'cdn');
  const text = hcl`
    # modules/shop/storage.tf
    resource "aws_s3_bucket" "files" {
      bucket_prefix = "paperboat-files-"
    }

    resource "aws_s3_bucket_public_access_block" "files" {
      bucket = aws_s3_bucket.files.id
      block_public_acls = true
      block_public_policy = true
      ignore_public_acls = true
      restrict_public_buckets = true
    }

    resource "aws_s3_bucket_versioning" "files" {
      bucket = aws_s3_bucket.files.id
      versioning_configuration {
        status = "Enabled"
      }
    }

    resource "aws_s3_bucket_lifecycle_configuration" "files" {
      bucket = aws_s3_bucket.files.id
      rule {
        id = "old-versions"
        status = "Enabled"
        filter {}
        noncurrent_version_expiration {
          noncurrent_days = 90
        }
        abort_incomplete_multipart_upload {
          days_after_initiation = 7
        }
      }
    }
  `;
  const access = hcl`
    # modules/shop/storage-access.tf: only the CDN may read
    resource "aws_cloudfront_origin_access_control" "files" {
      name = "shop-files"
      origin_access_control_origin_type = "s3"
      signing_behavior = "always"
      signing_protocol = "sigv4"
    }

    data "aws_iam_policy_document" "files" {
      statement {
        actions = ["s3:GetObject"]
        resources = ["\${aws_s3_bucket.files.arn}/static/*"]
        principals {
          type = "Service"
          identifiers = ["cloudfront.amazonaws.com"]
        }
        condition {
          test = "StringEquals"
          variable = "AWS:SourceArn"
          values = [aws_cloudfront_distribution.shop.arn]
        }
      }
    }

    resource "aws_s3_bucket_policy" "files" {
      bucket = aws_s3_bucket.files.id
      policy = data.aws_iam_policy_document.files.json
    }
  `;
  return [
    file('modules/shop/storage.tf', 'hcl', text, [
      ['block_public_policy', L('Nobody can make this bucket public by mistake, not even with a wrong policy.', 'Không ai lỡ tay mở công khai bucket này được, kể cả khi viết sai policy.')],
      ['status = "Enabled"', L('An overwritten or deleted file can be brought back.', 'File bị ghi đè hoặc xoá nhầm vẫn lấy lại được.')],
      ['noncurrent_days', L('Old versions cost money, too. After 90 days they go.', 'Phiên bản cũ cũng tốn tiền. Sau 90 ngày thì xoá.')],
      ['bucket_prefix', cdn ? L('Names of buckets are unique in the whole world. Terraform adds some characters at the end.', 'Tên bucket là duy nhất trên toàn thế giới. Terraform thêm vài ký tự vào cuối.') : L('Without a CDN, the application gives out signed links that expire after some minutes.', 'Chưa có CDN thì ứng dụng phát ra các đường link có chữ ký, hết hạn sau vài phút.')],
    ]),
    ...(cdn
      ? [
          file('modules/shop/storage-access.tf', 'hcl', access, [
            ['signing_behavior', L('CloudFront signs every request, so S3 knows who is asking.', 'CloudFront ký mọi request nên S3 biết ai đang hỏi.')],
            ['AWS:SourceArn', L('Not any distribution, only this one. Otherwise somebody else could use CloudFront to read your files.', 'Không phải distribution nào cũng được, chỉ đúng cái này. Nếu không, người khác có thể mượn CloudFront để đọc file của bạn.')],
            ['/static/*', L('Invoices lie outside this path, so the CDN cannot deliver them.', 'Hoá đơn nằm ngoài đường dẫn này nên CDN không phát ra được.')],
          ]),
        ]
      : []),
  ];
}
