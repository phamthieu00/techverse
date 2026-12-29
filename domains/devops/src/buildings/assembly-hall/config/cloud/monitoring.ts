import { L } from '@techverse/i18n';
import { has, type PartId, type Plan } from '../../model/plan';
import { file, hcl, type ConfigFile } from '../file';
import { called, num, shards, weakest, type Weakest } from '../net';
import { database, managedGateway } from './ref';

/** When somebody is woken up, and when it can wait until the morning. */

interface Metric {
  namespace: string;
  name: string;
  dimensions: string;
  statistic: string;
  threshold: number;
}

/** How CloudWatch sees that a part is at 80 percent of what it can take. */
function nearLimit(plan: Plan, { id, capacity, unit }: Weakest): Metric {
  const percent = { statistic: 'Average', threshold: 80 };
  const db = `{ DBInstanceIdentifier = ${database(plan, 'identifier')} }`;
  const group = (name: 'app' | 'worker' | 'gateway'): Metric => {
    const pool = has(plan, 'cluster') && name !== 'gateway';
    const machines = pool ? `aws_eks_node_group.pool["${name}"].resources[0].autoscaling_groups[0].name` : `"shop-${name}"`;
    return { namespace: 'AWS/EC2', name: 'CPUUtilization', dimensions: `{ AutoScalingGroupName = ${machines} }`, ...percent };
  };
  if (id === 'db' && unit === 'connections') return { namespace: 'AWS/RDS', name: 'DatabaseConnections', dimensions: db, statistic: 'Maximum', threshold: Math.round((capacity / shards(plan, 'db')) * 0.8) };
  const known: Partial<Record<PartId, Metric>> = {
    db: { namespace: 'AWS/RDS', name: 'CPUUtilization', dimensions: db, ...percent },
    replica: { namespace: 'AWS/RDS', name: 'CPUUtilization', dimensions: '{ DBInstanceIdentifier = "shop-read1" }', ...percent },
    cache: { namespace: 'AWS/ElastiCache', name: 'EngineCPUUtilization', dimensions: '{ ReplicationGroupId = "shop-cache" }', ...percent },
    search: { namespace: 'AWS/ES', name: 'CPUUtilization', dimensions: '{ DomainName = "shop-catalogue", ClientId = "111122223333" }', ...percent },
    worker: has(plan, 'queue') ? { namespace: 'AWS/SQS', name: 'ApproximateAgeOfOldestMessage', dimensions: '{ QueueName = "shop-jobs" }', statistic: 'Maximum', threshold: 300 } : group('worker'),
    queue: { namespace: 'AWS/SQS', name: 'ApproximateAgeOfOldestMessage', dimensions: '{ QueueName = "shop-jobs" }', statistic: 'Maximum', threshold: 300 },
    gateway: managedGateway(plan) ? { namespace: 'AWS/ApiGateway', name: 'Count', dimensions: '{ ApiId = aws_apigatewayv2_api.shop.id }', statistic: 'Sum', threshold: Math.round(capacity * 0.8 * 60) } : group('gateway'),
  };
  return known[id] ?? group('app');
}

export function monitoring(plan: Plan): ConfigFile[] {
  const weak = weakest(plan);
  const name = called(weak.id);
  const metric = nearLimit(plan, weak);
  const balanced = has(plan, 'lb');
  const count = (id: string, title: string) => [
    'metric_query {',
    `  id = "${id}"`,
    '  metric {',
    `    namespace = "${balanced ? 'AWS/ApplicationELB' : 'Shop'}"`,
    `    metric_name = "${title}"`,
    `    dimensions = ${balanced ? '{ LoadBalancer = aws_lb.web.arn_suffix }' : '{ Environment = "live" }'}`,
    '    period = 60',
    '    stat = "Sum"',
    '  }',
    '}',
  ];
  const text = hcl`
    # modules/shop/alarms.tf
    # This design carries about ${num(weak.rps).en} requests per second.
    # The first part to give way: ${name.en}.
    resource "aws_cloudwatch_metric_alarm" "errors" {
      alarm_name = "shop-customers-see-errors"
      alarm_description = "More than 1 in 100 requests fails"
      comparison_operator = "GreaterThanThreshold"
      threshold = 1
      evaluation_periods = 2
      treat_missing_data = "breaching"
      alarm_actions = [aws_sns_topic.oncall.arn]

      metric_query {
        id = "rate"
        expression = "100 * errors / requests"
        return_data = true
      }
      ${count('errors', balanced ? 'HTTPCode_Target_5XX_Count' : 'Errors')}
      ${count('requests', balanced ? 'RequestCount' : 'Requests')}
    }

    resource "aws_cloudwatch_metric_alarm" "near_the_limit" {
      alarm_name = "shop-near-the-limit"
      alarm_description = "Above 80 percent of what it can take: ${name.en}"
      namespace = "${metric.namespace}"
      metric_name = "${metric.name}"
      dimensions = ${metric.dimensions}
      statistic = "${metric.statistic}"
      comparison_operator = "GreaterThanThreshold"
      threshold = ${metric.threshold}
      period = 60
      evaluation_periods = 10
      alarm_actions = [aws_sns_topic.team.arn]
    }
  `;
  const targets = hcl`
    # modules/shop/alerting.tf: who hears about it
    resource "aws_sns_topic" "oncall" {
      name = "shop-oncall" # rings a telephone
    }
    resource "aws_sns_topic" "team" {
      name = "shop-team" # writes into the team chat
    }

    resource "aws_sns_topic_subscription" "oncall" {
      topic_arn = aws_sns_topic.oncall.arn
      protocol = "https"
      endpoint = var.oncall_webhook_url
      endpoint_auto_confirms = true
    }

    # logs are paid by volume: decide how long they stay
    resource "aws_cloudwatch_log_group" "app" {
      name = "/shop/app"
      retention_in_days = 30
    }
  `;
  return [
    file('modules/shop/alarms.tf', 'hcl', text, [
      ['expression', L('The share of failed requests, not their number. The alarm then works at night as well as in the rush.', 'Tính tỷ lệ request lỗi, không tính số lượng. Nhờ vậy cảnh báo đúng cả ban đêm lẫn giờ cao điểm.')],
      ['treat_missing_data', L('No numbers at all is an alarm, too. Silence is how a complete failure looks.', 'Không có số liệu nào cũng là báo động. Sập hoàn toàn thì trông giống im lặng.')],
      [
        '"shop-near-the-limit"',
        L(`In this design, the first part to give way is: ${name.en}. At 80 percent there is still time to do something.`, `Trong thiết kế này, phần đuối sức đầu tiên là: ${name.vi}. Ở mức 80 phần trăm vẫn còn thời gian để xử lý.`),
      ],
      ['evaluation_periods  = 10', L('Only after ten minutes in a row. A short peak is no reason to call anybody.', 'Phải kéo dài mười phút liền. Tải vọt lên một lúc thì chưa cần gọi ai.')],
    ]),
    file('modules/shop/alerting.tf', 'hcl', targets, [
      ['"shop-oncall"', L('Wakes somebody up. Only what customers feel may go here.', 'Kênh này đánh thức người trực. Chỉ gửi vào đây điều khách hàng cảm nhận được.')],
      ['"shop-team"', L('For the next morning.', 'Để sáng hôm sau xem.')],
      ['retention_in_days', L('Without this line, logs stay forever and the bill grows every month.', 'Thiếu dòng này thì log nằm lại mãi, và hoá đơn mỗi tháng một dày.')],
    ]),
  ];
}
