import { L } from '@techverse/i18n';

/** Words on the screen beside the terminal. What a job says is in the job. */
export const TEXT = {
  cards: L('GPUs', 'GPU'),
  weights: L('weights', 'trọng số'),
  cache: L('KV cache, filled', 'KV cache, đã đầy'),
  reserved: L('KV cache, empty', 'KV cache, còn trống'),
  runtime: L('runtime', 'runtime'),
  other: L('other programs', 'chương trình khác'),
  memory: L('{used} of {total} GiB', '{used} trên {total} GiB'),
  load: L('utilisation', 'mức sử dụng'),
  nothing: L('No model is loaded', 'Chưa có mô hình nào được nạp'),
  starting: L('starting', 'đang khởi động'),
  stopping: L('stopping', 'đang dừng'),
  requests: L('{running} running, {waiting} waiting, cache {cache}%', '{running} đang chạy, {waiting} đang chờ, cache {cache}%'),
  onHost: L('{share}% on the CPU', '{share}% trên CPU'),
  card: L('GPU {index}: {used} of {total} GiB in use, utilisation {load}%, {watts} W, {celsius} °C.', 'GPU {index}: đang dùng {used} trên {total} GiB, mức sử dụng {load}%, {watts} W, {celsius} °C.'),
  summary: L('Screen of gpu-1. {cards} {servers}', 'Màn hình của gpu-1. {cards} {servers}'),
} as const;
