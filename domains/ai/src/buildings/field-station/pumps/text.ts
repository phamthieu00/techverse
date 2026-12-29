import { L, type LocalizedText } from '@techverse/i18n';
import type { SplitWay } from './pipeline';
import type { Join, PumpColumn } from './world';

export const COLUMN_TEXT: Record<PumpColumn, LocalizedText> = {
  vibration: L('Vibration at the bearing, mm/s', 'Độ rung ở ổ trục, mm/s'),
  motor_temp: L('Motor temperature, °C', 'Nhiệt độ động cơ, °C'),
  pressure: L('Outlet pressure, bar', 'Áp suất đầu ra, bar'),
  days_since_repair: L('Days since the last repair', 'Số ngày từ lần sửa gần nhất'),
  altitude_m: L('Altitude of the pump house, m', 'Độ cao của trạm bơm, m'),
  running_hours: L('Hours on the meter', 'Số giờ trên đồng hồ'),
  repair_minutes: L('Minutes booked on the repair order of this row', 'Số phút ghi trên lệnh sửa chữa của dòng này'),
};

export const JOIN_TEXT: Record<Join, { name: LocalizedText; code: string }> = {
  nearest: { name: L('nearest in time', 'gần nhất về thời gian'), code: 'WHERE o.day BETWEEN r.day - 7 AND r.day + 6\nORDER BY abs(o.day - r.day) LIMIT 1' },
  past: { name: L('last one closed', 'lệnh đã đóng gần nhất'), code: 'WHERE o.day BETWEEN r.day - 7 AND r.day - 1\nORDER BY o.day DESC LIMIT 1' },
};

export const SPLIT_TEXT: Record<SplitWay, { name: LocalizedText; note: LocalizedText }> = {
  rows: { name: L('random rows', 'dòng ngẫu nhiên'), note: L('A quarter of all rows, drawn at random, validates.', 'Một phần tư số dòng, rút ngẫu nhiên, dùng để validation.') },
  time: { name: L('by time', 'theo thời gian'), note: L('Days 1 to 38 train, days 46 to 60 validate. The 7 days between are left out, because their labels look ahead.', 'Ngày 1 tới 38 để huấn luyện, ngày 46 tới 60 để validation. Bỏ 7 ngày ở giữa vì nhãn của chúng nhìn về phía trước.') },
  pump: { name: L('by pump', 'theo máy bơm'), note: L('60 pumps train and 20 others validate, each with all its days.', '60 máy để huấn luyện và 20 máy khác để validation, mỗi máy với trọn các ngày của nó.') },
};

export const TOOLS = ['report', 'columns', 'around', 'split', 'records'] as const;
export type ToolId = (typeof TOOLS)[number];
export const TOOL_TEXT: Record<ToolId, LocalizedText> = {
  report: L('Report', 'Báo cáo'),
  columns: L('Columns', 'Các cột'),
  around: L('Around a failure', 'Quanh một lần hỏng'),
  split: L('Split', 'Cách chia'),
  records: L('Records', 'Bản ghi'),
};

export const TEXT = {
  pipeline: L('The pipeline', 'Pipeline'),
  columns: L('Columns the model sees', 'Các cột mô hình nhìn thấy'),
  join: L('Which repair order belongs to a row', 'Lệnh sửa chữa nào thuộc về một dòng'),
  split: L('How rows are divided', 'Cách chia các dòng'),
  forest: L('Then a random forest of 40 trees is trained. It is right in every version of this pipeline.', 'Sau đó một random forest 40 cây được huấn luyện. Phần này đúng trong mọi phiên bản của pipeline.'),
  training: L('Training… {share}%', 'Đang huấn luyện… {share}%'),
  ready: L('Trained', 'Đã huấn luyện'),
  look: L('Look around', 'Xem xét'),
  rowsRight: L('Validation rows right', 'Số dòng validation đúng'),
  never: L('Always saying "no failure"', 'Luôn nói “không hỏng”'),
  neverNote: L('would be right this often', 'cũng đúng chừng này'),
  ap: L('Average precision', 'Average precision'),
  apNote: L('guessing gets {base}', 'đoán mò được {base}'),
  caught: L('Rows before a failure', 'Dòng ngay trước khi hỏng'),
  caughtNote: L('{tp} flagged, {fn} missed; {fp} false alarms', '{tp} được cảnh báo, {fn} bị bỏ sót; {fp} báo động giả'),
  shuffled: L('Average precision lost when the column is shuffled in validation', 'Average precision mất đi khi cột bị xáo trộn trên validation'),
  correlation: L('Correlation with the label over all rows', 'Tương quan với nhãn trên mọi dòng'),
  checking: L('Shuffling the columns one by one…', 'Đang xáo trộn từng cột một…'),
  aroundText: L('Mean over all failures at the old plant. Day 0 is the day of the failure. The label is yes from day -6 to day 0.', 'Trung bình trên mọi lần hỏng ở nhà máy cũ. Ngày 0 là ngày hỏng. Nhãn là có từ ngày -6 tới ngày 0.'),
  aroundPick: L('Column', 'Cột'),
  aroundX: L('days from the failure', 'số ngày tính từ lần hỏng'),
  aroundLabel: L('Mean {column} around a failure: {far} sixteen days before, {near} on the day before, {after} on the day after.', '{column} trung bình quanh một lần hỏng: {far} vào mười sáu ngày trước, {near} vào hôm trước, {after} vào hôm sau.'),
  failure: L('failure', 'hỏng'),
  trainPart: L('Training', 'Huấn luyện'),
  validationPart: L('Validation', 'Validation'),
  pumps: L('Pumps', 'Máy bơm'),
  days: L('Days', 'Ngày'),
  range: L('{from} to {to}', '{from} tới {to}'),
  shared: L('Validation pumps that also train', 'Máy validation cũng có trong huấn luyện'),
  sharedValue: L('{shared} of {all}', '{shared} trên {all}'),
  neighbours: L('Validation rows with a training row of the same pump one day away', 'Dòng validation có dòng huấn luyện của cùng máy cách một ngày'),
  pump: L('Pump', 'Máy bơm'),
  day: L('day', 'ngày'),
  part: L('part', 'phần'),
  label: L('fails within 7 days', 'hỏng trong 7 ngày'),
  yes: L('yes', 'có'),
  no: L('no', 'không'),
  recordsText: L('The days around the first failure of this pump. T marks a training row, V a validation row.', 'Những ngày quanh lần hỏng đầu tiên của máy này. T là dòng huấn luyện, V là dòng validation.'),
  noFailure: L('This pump did not fail in the 60 days. These are its first days.', 'Máy này không hỏng trong 60 ngày. Đây là những ngày đầu của nó.'),
  releases: L('At the new plant', 'Ở nhà máy mới'),
  install: L('Install at the new plant', 'Lắp ở nhà máy mới'),
  installNote: L('This plays 60 days at the new plant with the pipeline above.', 'Thao tác này chạy 60 ngày ở nhà máy mới với pipeline phía trên.'),
  promised: L('Validation said', 'Validation nói'),
  came: L('New plant', 'Nhà máy mới'),
  alarms: L('Correct alarms', 'Cảnh báo đúng'),
  alarmsValue: L('{tp} of {all}', '{tp} trên {all}'),
  fieldLabel: L('80 pumps at the new plant over {day} days: {caught} days caught before a failure, {missed} missed, {alarms} false alarms.', '80 máy bơm ở nhà máy mới qua {day} ngày: {caught} ngày trước khi hỏng được báo đúng, {missed} bị bỏ sót, {alarms} báo động giả.'),
  fieldText: L('One line per pump, one column per day. Pumps are ordered by their first failure.', 'Mỗi hàng ngang là một máy, mỗi cột là một ngày. Các máy xếp theo lần hỏng đầu tiên.'),
  fieldDay: L('day {day} of {all}', 'ngày {day} trên {all}'),
  caughtDays: L('Failure ahead, flagged', 'Sắp hỏng, có cảnh báo'),
  missedDays: L('Failure ahead, silence', 'Sắp hỏng, im lặng'),
  falseDays: L('False alarm', 'Báo động giả'),
  installation: L('Installation {n}', 'Lần lắp {n}'),
};
