import { L } from '@techverse/i18n';

/**
 * The names of the controls in the workshop. The view shows them, and the hints
 * of the jobs quote them, so both read them from here.
 */
export const LABELS = {
  tabJob: L('Job', 'Việc cần làm'),
  tabPart: L('Part', 'Thành phần'),
  tabParts: L('Parts', 'Linh kiện'),
  tabReview: L('Review', 'Rà soát'),
  tabCost: L('Cost', 'Chi phí'),
  tabLog: L('Log', 'Nhật ký'),

  load: L('Load', 'Mức tải'),
  double: L('×2', '×2'),
  surge: L('×10 for 10 minutes', '×10 trong 10 phút'),
  findLimit: L('Find the limit', 'Tìm giới hạn'),
  bots: L('Bots', 'Bot'),

  rooms: L('Rooms', 'Phòng máy'),
  zones: L('Zones', 'Zone'),
  size: L('Size', 'Kích cỡ'),
  count: L('Count', 'Số lượng'),
  standby: L('Standby', 'Standby'),
  autoscaler: L('Autoscaler, up to', 'Autoscaler, tối đa'),
  add: L('Add', 'Thêm'),
  remove: L('Remove', 'Gỡ bỏ'),

  /** In the tab of a part. */
  breakMachine: L('Break one machine', 'Làm hỏng một máy'),
  /** In the tab `tabReview`. */
  loseRoom: L('Lose room A', 'Mất phòng máy A'),
  loseZone: L('Lose zone A', 'Mất zone A'),
  cutPower: L('Cut the power', 'Cắt điện'),
  loseSite: L('Lose the whole site', 'Mất cả địa điểm'),
  emptyCache: L('Empty the cache', 'Xoá sạch cache'),
  repair: L('Repair everything', 'Sửa mọi thứ'),
} as const;
