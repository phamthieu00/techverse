import { L } from '@techverse/i18n';

/** Words on the network screen of the room. What a job says is in `jobs/`. */
export const TEXT = {
  network: L('Network', 'Mạng'),
  you: L('you', 'bạn'),
  unknown: L('not found yet', 'chưa tìm thấy'),
  reachable: L('ports you can reach', 'cổng bạn chạm tới được'),
  found: L('ports found', 'cổng đã tìm thấy'),
  none: L('none', 'chưa có'),
  loggedIn: L('logged in as {user}', 'đang đăng nhập: {user}'),
} as const;
