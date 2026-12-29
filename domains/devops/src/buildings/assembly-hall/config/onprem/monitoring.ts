import { L } from '@techverse/i18n';
import { has, type PartId, type Plan } from '../../model/plan';
import { doc, file, rows, type ConfigFile } from '../file';
import { called, count, INTERNAL, IP, num, weakest, type Weakest } from '../net';

/** What is measured, and when somebody is woken up. */

const cpu = (role: string): string => `1 - avg(rate(node_cpu_seconds_total{role="${role}", mode="idle"}[5m])) > 0.8`;
const bits = (role: string, gbps: number): string => `sum(rate(node_network_transmit_bytes_total{role="${role}", device="wan0"}[5m])) * 8 > ${Math.round(gbps * 800)}e6`;

/** How to see that a part is at 80 percent of what it can take. */
function nearLimit({ id, capacity, unit }: Weakest): string {
  const most = Math.round(capacity * 0.8);
  if (id === 'db' && unit === 'connections') return `sum(pg_stat_activity_count) > ${most}`;
  const known: Partial<Record<PartId, string>> = {
    line: bits('border', capacity),
    firewall: bits('firewall', capacity),
    lb: `sum(rate(haproxy_frontend_http_requests_total{proxy="web"}[5m])) > ${most}`,
    gateway: `sum(rate(kong_http_requests_total[5m])) > ${most}`,
    cache: `sum(rate(redis_commands_processed_total[5m])) > ${most}`,
    queue: `sum(rate(kafka_server_brokertopicmetrics_messagesin_total[5m])) > ${most}`,
    storage: `sum(rate(minio_s3_traffic_sent_bytes[5m])) * 8 > ${Math.round(capacity * 800)}e6`,
  };
  return known[id] ?? cpu(id);
}

export function monitoring(plan: Plan): ConfigFile[] {
  const weak = weakest(plan);
  const name = called(weak.id);
  const balanced = has(plan, 'lb');
  const errors = balanced
    ? ['sum(rate(haproxy_frontend_http_responses_total{proxy="web", code="5xx"}[5m]))', '  / sum(rate(haproxy_frontend_http_responses_total{proxy="web"}[5m])) > 0.01']
    : ['sum(rate(http_requests_total{job="shop", status=~"5.."}[5m]))', '  / sum(rate(http_requests_total{job="shop"}[5m])) > 0.01'];
  const rules = doc`
    # /etc/prometheus/rules/shop.yml
    # This design carries about ${num(weak.rps).en} requests per second.
    # The first part to give way: ${name.en}.
    groups:
      - name: shop
        rules:
          - alert: CustomersSeeErrors
            expr: |
              ${errors}
            for: 2m
            labels: { severity: page }
            annotations:
              summary: "More than 1 in 100 requests fails"
              runbook: https://wiki.int.paperboat.example/runbooks/errors

          - alert: NearTheLimit
            expr: ${nearLimit(weak)}
            for: 10m
            labels: { severity: ticket }
            annotations:
              summary: "Above 80 percent of what it can take: ${name.en}"
          ${
            has(plan, 'backup') && [
              '',
              '- alert: BackupTooOld',
              '  expr: pgbackrest_backup_since_last_completion_seconds > 93600',
              '  for: 5m',
              '  labels: { severity: ticket }',
              '  annotations:',
              '    summary: "The last backup is more than 26 hours old"',
            ]
          }
  `;

  const job = (title: string, targets: string[], labels: string) => [`- job_name: ${title}`, '  static_configs:', `    - labels: { role: ${labels} }`, '      targets:', ...targets.map((entry) => `        ${entry}`)];
  const target = (address: string, port: number) => `- ${address}:${port}`;
  const scrape = doc`
    # /etc/prometheus/prometheus.yml on ${IP.monitoring}
    global:
      scrape_interval: 15s
      evaluation_interval: 15s

    rule_files: [/etc/prometheus/rules/*.yml]
    alerting:
      alertmanagers:
        - static_configs:
            - targets: [${IP.monitoring}:9093, 10.20.60.12:9093]

    scrape_configs:
      ${job('servers', rows(count(plan, 'app'), (n) => target(IP.app(n), 9100)), 'app')}
      - job_name: others
        file_sd_configs:
          # every other machine: one file for each kind, with its role
          - files: [/etc/prometheus/targets/*.yml]
      ${!balanced && !has(plan, 'cluster') && job('shop', rows(count(plan, 'app'), (n) => target(IP.app(n), 8080)), 'app')}
      ${!balanced && has(plan, 'cluster') && ['- job_name: shop', '  kubernetes_sd_configs:', '    - role: pod', `      api_server: https://k8s.${INTERNAL}:6443`, '      authorization: { credentials_file: /etc/prometheus/k8s-token }', '      tls_config: { ca_file: /etc/prometheus/k8s-ca.crt }', '      namespaces: { names: [shop] }']}
      ${balanced && job('haproxy', rows(count(plan, 'lb'), (n) => target(IP.lb(n), 8405)), 'lb')}
      ${has(plan, 'gateway') && job('kong', rows(count(plan, 'gateway'), (n) => target(IP.gateway(n), 8100)), 'gateway')}
      ${has(plan, 'db') && job('postgres', plan.parts.db?.standby ? rows(count(plan, 'db') * 2, (n) => target(IP.db(Math.ceil(n / 2), n % 2 === 1 ? 1 : 2), 9187)) : rows(count(plan, 'db'), (n) => target(IP.db(n), 9187)), 'db')}
      ${has(plan, 'cache') && job('redis', rows(count(plan, 'cache'), (n) => target(IP.cache(n), 9121)), 'cache')}
  `;
  return [
    file('/etc/prometheus/rules/shop.yml', 'yaml', rules, [
      ['alert: CustomersSeeErrors', L('The most important alert measures what customers notice, not how busy a processor is.', 'Cảnh báo quan trọng nhất đo điều khách cảm nhận được, không phải CPU bận bao nhiêu.')],
      ['severity: page', L('Somebody gets a call, also at night. Only use this when a customer is affected.', 'Có người bị gọi dậy, kể cả ban đêm. Chỉ dùng mức này khi khách hàng bị ảnh hưởng.')],
      [
        'alert: NearTheLimit',
        L(`In this design, the first part to give way is: ${name.en}. When it is at 80 percent, there is still time to do something.`, `Trong thiết kế này, phần đuối sức đầu tiên là: ${name.vi}. Khi nó tới 80 phần trăm thì vẫn còn thời gian để xử lý.`),
      ],
      ['severity: ticket', L('Work for tomorrow morning. Nobody has to get up for it.', 'Việc của sáng mai. Không ai phải thức dậy vì nó.')],
      has(plan, 'backup') && ['alert: BackupTooOld', L('A backup that fails quietly is only noticed on the day you need it.', 'Sao lưu hỏng trong im lặng thì tới ngày cần mới biết.')],
    ]),
    file('/etc/prometheus/prometheus.yml', 'yaml', scrape, [
      ['scrape_interval', L('Every 15 seconds Prometheus fetches the numbers from each machine.', 'Cứ 15 giây Prometheus lại tới từng máy lấy số liệu.')],
      ['alertmanagers', L('Two of them, so that an alert still goes out when one monitoring server is down.', 'Có hai cái, để cảnh báo vẫn được gửi đi khi một máy giám sát hỏng.')],
      [`- ${IP.app(1)}:9100`, L('One line for each server. A server that is missing here can die unnoticed.', 'Mỗi máy chủ một dòng. Máy nào không có tên ở đây thì chết cũng không ai hay.')],
    ]),
  ];
}
