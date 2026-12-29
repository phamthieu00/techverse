import { L } from '@techverse/i18n';
import { TARGET } from '../../engine/flow';
import { has, type Plan } from '../../model/plan';
import { backlog, deployment, scaling } from '../common/kubernetes';
import { file, hcl, type ConfigFile } from '../file';
import { cores, count, instance, most, num, pods, poolSize, RELEASE, shards, SITE } from '../net';
import { exposed, group, ownGateway, REGION, subnets } from './ref';

/** Everything that runs your own code: instances, or a cluster with its nodes. */

const REGISTRY = `111122223333.dkr.ecr.${REGION}.amazonaws.com`;
const QUEUE_URL = `https://sqs.${REGION}.amazonaws.com/111122223333/shop-jobs`;
/** The newest Amazon Linux 2023 for Graviton processors. */
const IMAGE = 'resolve:ssm:/aws/service/ami-amazon-linux-latest/al2023-ami-kernel-default-arm64';

/** Where the application finds the other parts: one entry for each part of the design. */
function settings(plan: Plan): [name: string, value: string][] {
  const several = shards(plan, 'db') > 1;
  const list: [string, string][] = [['APP_URL', `"https://${SITE}"`]];
  if (has(plan, 'pooler')) list.push(['DB_HOST', several ? 'jsonencode({ for n, proxy in aws_db_proxy.shop : n => proxy.endpoint })' : 'aws_db_proxy.shop.endpoint']);
  else if (has(plan, 'db')) list.push(['DB_HOST', several ? 'jsonencode({ for n, db in aws_db_instance.shop : n => db.address })' : 'aws_db_instance.shop.address']);
  else list.push(['DB_HOST', '"/run/postgresql"']);
  list.push(['DB_POOL_SIZE', `"${poolSize(plan)}"`]);
  if (has(plan, 'replica')) list.push(['DB_READ_HOST', `"db-read.internal.${SITE}"`]);
  if (has(plan, 'cache')) {
    const cluster = shards(plan, 'cache') > 1;
    list.push(['CACHE_HOST', `aws_elasticache_replication_group.cache.${cluster ? 'configuration_endpoint_address' : 'primary_endpoint_address'}`]);
  }
  if (has(plan, 'search')) list.push(['SEARCH_URL', '"https://${aws_opensearch_domain.catalogue.endpoint}"']);
  if (has(plan, 'queue')) list.push(['QUEUE_URL', 'aws_sqs_queue.jobs.url']);
  if (has(plan, 'storage')) list.push(['FILES_BUCKET', 'aws_s3_bucket.files.bucket']);
  if (has(plan, 'secrets')) list.push(['SECRETS_PREFIX', '"shop/live/"']);
  return list;
}

/** What a new machine is told when it starts. */
function env(plan: Plan): ConfigFile {
  const cluster = has(plan, 'cluster');
  const copies = cluster ? pods(plan, 'app').most : most(plan, 'app');
  const [each, together] = [num(copies), num(copies * poolSize(plan))];
  const text = hcl`
    # modules/shop/settings.tf: what the application has to know. No secrets in here.
    locals {
      settings = {
        ${settings(plan).map(([name, value]) => `${name} = ${value}`)}
      }
    }

    ${
      cluster
        ? hcl`
            # every pod gets these as environment variables
            resource "kubernetes_config_map_v1" "shop" {
              metadata {
                name = "shop-env"
                namespace = "shop"
              }
              data = local.settings
            }
          `
        : hcl`
            # one parameter for each line, read by every machine when it starts
            resource "aws_ssm_parameter" "settings" {
              for_each = local.settings
              name = "/shop/live/\${each.key}"
              type = "String"
              value = each.value
            }
          `
    }
  `;
  return file('modules/shop/settings.tf', 'hcl', text, [
    [
      'DB_HOST',
      has(plan, 'pooler')
        ? L('The address of the proxy. Terraform knows it, so nobody has to copy it.', 'Địa chỉ của proxy. Terraform biết sẵn nên không ai phải chép tay.')
        : has(plan, 'db')
          ? L('The name of the database. It stays the same when the standby takes over.', 'Tên của cơ sở dữ liệu. Khi standby tiếp quản, tên này vẫn giữ nguyên.')
          : L('A socket on the machine itself: the database runs beside the application. A second machine would have its own data.', 'Một socket ngay trên máy: cơ sở dữ liệu chạy cạnh ứng dụng. Thêm máy thứ hai là nó có dữ liệu riêng.'),
    ],
    [
      'DB_POOL_SIZE',
      cluster
        ? L(`Connections that one pod keeps open. With ${each.en} pods, that makes ${together.en}.`, `Số kết nối mỗi pod giữ mở. Với ${each.vi} pod thì tổng là ${together.vi}.`)
        : L(`Connections that one machine keeps open. With ${each.en} machines, that makes ${together.en}.`, `Số kết nối mỗi máy giữ mở. Với ${each.vi} máy thì tổng là ${together.vi}.`),
    ],
    [cluster ? 'kubernetes_config_map_v1' : 'aws_ssm_parameter" "settings"', L('The settings are stored beside the machines, not inside the image. The same image runs in the test and in the live shop.', 'Thiết lập được lưu bên ngoài image. Cùng một image chạy được cả ở môi trường thử lẫn cửa hàng thật.')],
  ]);
}

/** The recipe for one machine, shared by the application and the workers. */
function template(plan: Plan, id: 'app' | 'worker'): string {
  return hcl`
    resource "aws_launch_template" "${id}" {
      name_prefix = "shop-${id}-"
      image_id = "${IMAGE}"
      instance_type = "${instance(plan, id)}"
      vpc_security_group_ids = [${group(id)}]
      user_data = base64encode(templatefile("start-${id}.sh", { release = "${RELEASE}" }))

      iam_instance_profile {
        name = aws_iam_instance_profile.${id}.name
      }
      metadata_options {
        http_tokens = "required"
      }
    }
  `;
}

/** One server that people reach directly. */
function single(plan: Plan): ConfigFile {
  const servers = count(plan, 'app');
  const text = hcl`
    # modules/shop/app.tf
    ${template(plan, 'app')}

    resource "aws_instance" "app" {
      ${servers > 1 && `count = ${servers}`}
      subnet_id = values(aws_subnet.public)[${servers > 1 ? 'count.index % length(aws_subnet.public)' : '0'}].id

      launch_template {
        id = aws_launch_template.app.id
        version = aws_launch_template.app.latest_version
      }
      root_block_device {
        volume_size = 100
        volume_type = "gp3"
        encrypted = true
      }
      tags = { Name = "shop-app" }
    }

    # the address that customers use. It belongs to one server only.
    resource "aws_eip" "app" {
      domain = "vpc"
      instance = aws_instance.app${servers > 1 ? '[0]' : ''}.id
    }
  `;
  return file('modules/shop/app.tf', 'hcl', text, [
    ['instance_type', L(`The size of the machine: ${cores(plan, 'app')} vCPU. Another size needs a restart.`, `Cỡ máy: ${cores(plan, 'app')} vCPU. Đổi cỡ thì phải khởi động lại.`)],
    ['instance = aws_instance.app', servers > 1 ? L(`All customers come to the first server. The other ${servers - 1} have nothing to do, because nobody spreads the requests.`, `Mọi khách đều vào máy đầu tiên. ${servers - 1} máy còn lại không có việc, vì không có gì chia request.`) : L('All customers come to this one server. If it is down, the shop is closed.', 'Mọi khách đều vào đúng máy này. Máy hỏng là cửa hàng đóng cửa.')],
    ['encrypted', L('The disk is encrypted. AWS keeps the key.', 'Ổ đĩa được mã hoá. AWS giữ khoá.')],
    ['http_tokens', L('Only the new form of the metadata service. An old trick to steal the rights of the machine no longer works.', 'Chỉ cho dùng metadata service bản mới. Mánh cũ để lấy trộm quyền của máy không còn tác dụng.')],
  ]);
}

function fleet(plan: Plan): ConfigFile {
  const least = count(plan, 'app');
  const top = most(plan, 'app');
  const scales = top > least;
  const text = hcl`
    # modules/shop/app.tf
    ${template(plan, 'app')}

    resource "aws_autoscaling_group" "app" {
      name = "shop-app"
      min_size = ${least}
      max_size = ${top}
      ${!scales && `desired_capacity = ${least}`}
      vpc_zone_identifier = ${subnets('app')}
      ${has(plan, 'lb') || ownGateway(plan) ? ['target_group_arns = [aws_lb_target_group.app.arn]', 'health_check_type = "ELB"'] : 'health_check_type = "EC2"'}
      health_check_grace_period = 90
      default_instance_warmup = 120

      launch_template {
        id = aws_launch_template.app.id
        version = aws_launch_template.app.latest_version
      }
      instance_refresh {
        strategy = "Rolling"
        preferences {
          min_healthy_percentage = 100
          max_healthy_percentage = 125
          auto_rollback = true
        }
      }
    }
    ${
      scales &&
      hcl`

        resource "aws_autoscaling_policy" "app" {
          name = "cpu"
          autoscaling_group_name = aws_autoscaling_group.app.name
          policy_type = "TargetTrackingScaling"
          target_tracking_configuration {
            target_value = ${Math.round(TARGET * 100)}
            predefined_metric_specification {
              predefined_metric_type = "ASGAverageCPUUtilization"
            }
          }
        }
      `
    }
  `;
  return file('modules/shop/app.tf', 'hcl', text, [
    ['instance_type', L(`The size of one machine: ${cores(plan, 'app')} vCPU.`, `Cỡ của một máy: ${cores(plan, 'app')} vCPU.`)],
    ['min_size', scales ? L(`${num(least).en} run even at night. They have to survive the first two minutes of a rush alone.`, `${num(least).vi} máy chạy kể cả ban đêm. Khi khách ập tới, chúng phải tự gánh hai phút đầu.`) : L('Lowest and highest number are the same. The group replaces dead machines but does not grow.', 'Số ít nhất và nhiều nhất bằng nhau. Nhóm thay máy chết nhưng không tự lớn lên.')],
    scales && ['target_value', L(`The group adds machines until the average is ${Math.round(TARGET * 100)} percent. The free ${100 - Math.round(TARGET * 100)} percent cover the time until new ones are ready.`, `Nhóm thêm máy cho tới khi trung bình còn ${Math.round(TARGET * 100)} phần trăm. ${100 - Math.round(TARGET * 100)} phần trăm để trống là phần dự trữ trong lúc chờ máy mới.`)],
    scales && ['max_size', L('A brake for the bill. It also protects the database from too many connections.', 'Cái phanh cho hoá đơn. Nó cũng giữ cho cơ sở dữ liệu không bị quá nhiều kết nối.')],
    ['default_instance_warmup', L('A new machine needs about two minutes until it counts.', 'Máy mới cần khoảng hai phút mới được tính.')],
    ['auto_rollback', L('A release replaces the machines step by step. If the new ones do not become healthy, the old version comes back.', 'Khi phát hành, máy được thay từng bước. Máy mới không khoẻ thì phiên bản cũ tự quay lại.')],
  ]);
}

export function app(plan: Plan): ConfigFile[] {
  if (has(plan, 'cluster')) return [deployment(plan, 'app', REGISTRY), scaling(plan, 'app', null), env(plan)];
  return [exposed(plan) ? single(plan) : fleet(plan), env(plan)];
}

export function worker(plan: Plan): ConfigFile[] {
  const queue = has(plan, 'queue');
  if (has(plan, 'cluster')) return [deployment(plan, 'worker', REGISTRY), scaling(plan, 'worker', queue ? { type: 'sqs', url: QUEUE_URL, region: REGION } : null)];
  const least = count(plan, 'worker');
  const top = most(plan, 'worker');
  const scales = top > least;
  const length = backlog(cores(plan, 'worker'));
  const machines = hcl`
    # modules/shop/worker.tf
    ${template(plan, 'worker')}

    resource "aws_autoscaling_group" "worker" {
      name = "shop-worker"
      min_size = ${least}
      max_size = ${top}
      vpc_zone_identifier = ${subnets('app')}
      enabled_metrics = ["GroupInServiceInstances"]

      mixed_instances_policy {
        instances_distribution {
          on_demand_base_capacity = 1
          on_demand_percentage_above_base_capacity = 0
          spot_allocation_strategy = "price-capacity-optimized"
        }
        launch_template {
          launch_template_specification {
            launch_template_id = aws_launch_template.worker.id
            version = aws_launch_template.worker.latest_version
          }
          override {
            instance_type = "${instance(plan, 'worker')}"
          }
          override {
            instance_type = "${instance(plan, 'worker').replace('m7g', 'm6g')}"
          }
        }
      }
    }
  `;
  const files = [
    file('modules/shop/worker.tf', 'hcl', machines, [
      ['on_demand_base_capacity', L('One machine is always a normal one, so the queue never stands still completely.', 'Luôn có một máy loại thường, để hàng đợi không bao giờ đứng yên hoàn toàn.')],
      ['on_demand_percentage_above_base_capacity', L('All others are Spot: much cheaper, but AWS may take them back with two minutes\' notice. The job then goes back into the queue.', 'Các máy còn lại là Spot: rẻ hơn nhiều, nhưng AWS có thể lấy lại, chỉ báo trước hai phút. Việc đang làm quay lại hàng đợi.')],
      ['override', L('More than one type of machine. If one type is scarce, the group takes the other.', 'Nhiều hơn một loại máy. Loại này khan hiếm thì nhóm lấy loại kia.')],
      ['max_size', scales ? L(`Up to ${num(top).en} machines when many orders are waiting.`, `Tới ${num(top).vi} máy khi có nhiều đơn đang chờ.`) : L('The number is fixed. A long queue is worked off more slowly, but nothing is lost.', 'Số máy cố định. Hàng đợi dài thì xử lý chậm hơn, nhưng không mất gì.')],
    ]),
  ];
  if (!scales || !queue) return files;
  const metric = (id: string, namespace: string, name: string, dimension: string, value: string, stat: string) => [
    'metrics {',
    `  id = "${id}"`,
    '  return_data = false',
    '  metric_stat {',
    `    stat = "${stat}"`,
    '    metric {',
    `      namespace = "${namespace}"`,
    `      metric_name = "${name}"`,
    '      dimensions {',
    `        name = "${dimension}"`,
    `        value = ${value}`,
    '      }',
    '    }',
    '  }',
    '}',
  ];
  const policy = hcl`
    # modules/shop/worker-scaling.tf
    resource "aws_autoscaling_policy" "worker" {
      name = "backlog"
      autoscaling_group_name = aws_autoscaling_group.worker.name
      policy_type = "TargetTrackingScaling"

      target_tracking_configuration {
        # one job takes 40 ms of a core: ten seconds of work for one machine
        target_value = ${length}

        customized_metric_specification {
          ${metric('waiting', 'AWS/SQS', 'ApproximateNumberOfMessagesVisible', 'QueueName', 'aws_sqs_queue.jobs.name', 'Average')}
          ${metric('machines', 'AWS/AutoScaling', 'GroupInServiceInstances', 'AutoScalingGroupName', 'aws_autoscaling_group.worker.name', 'Average')}
          metrics {
            id = "backlog"
            expression = "waiting / machines"
            return_data = true
          }
        }
      }
    }
  `;
  files.push(
    file('modules/shop/worker-scaling.tf', 'hcl', policy, [
      ['expression', L('Not the processor counts here, but how many messages are waiting for each machine.', 'Ở đây không tính CPU mà tính mỗi máy đang có bao nhiêu thông điệp chờ.')],
      ['target_value', L(`Up to ${num(length).en} waiting messages for each machine are fine. More than that, and the group grows.`, `Mỗi máy có tối đa ${num(length).vi} thông điệp chờ thì vẫn ổn. Nhiều hơn thì nhóm lớn lên.`)],
      ['ApproximateNumberOfMessagesVisible', L('Messages that nobody has taken yet. SQS counts them itself.', 'Những thông điệp chưa ai lấy. SQS tự đếm.')],
    ]),
  );
  return files;
}
