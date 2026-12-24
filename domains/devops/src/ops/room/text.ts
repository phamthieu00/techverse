import { L } from '@techverse/i18n';

/** Words on the dashboard of the room. What a job says is in the job. */
export const TEXT = {
  cluster: L('Cluster', 'Cluster'),
  answers: L('good answers', 'phản hồi tốt'),
  lastMinutes: L('last 3 minutes', '3 phút gần nhất'),
  you: L('you', 'bạn'),
  notReady: L('NotReady', 'NotReady'),
  cordoned: L('cordoned', 'bị cordon'),
  waiting: L('{count} pods wait for a node', '{count} pod đang chờ node'),
  calm: L('No alert is firing', 'Không có cảnh báo nào'),
  more: L('and {count} more', 'và {count} cảnh báo nữa'),
  summary: L('Dashboard: {share} good answers, {ready} of {nodes} nodes ready, {alerts} alerts firing', 'Bảng theo dõi: {share} phản hồi tốt, {ready}/{nodes} node sẵn sàng, {alerts} cảnh báo đang kêu'),
} as const;
