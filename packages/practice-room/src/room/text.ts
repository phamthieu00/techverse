import { L } from '@techverse/i18n';

/** Words every room shares. What a room adds is in its `RoomSetup`; what a job says is in the job. */
export const TEXT = {
  views: L('Where to look', 'Hướng nhìn'),
  room: L('Room', 'Phòng'),
  terminal: L('Terminal', 'Terminal'),
  board: L('Board', 'Bảng'),
  roomHint: L('Drag to look around. Click the screen to sit down.', 'Kéo để nhìn quanh. Bấm vào màn hình để ngồi vào bàn.'),
  sitDown: L('Sit down at the terminal', 'Ngồi vào terminal'),
  showSheet: L('Show the job sheet', 'Hiện nhiệm vụ'),
  hideSheet: L('Hide the job sheet', 'Ẩn nhiệm vụ'),

  log: L('Terminal output', 'Nội dung terminal'),
  input: L('Command line', 'Dòng lệnh'),
  secret: L('Hidden input, nothing appears while you type', 'Ô nhập ẩn, khi gõ không có gì hiện ra'),
  keys: L('Tab completes, the arrow keys recall earlier commands, Ctrl+C cancels.', 'Tab để tự hoàn thành, phím mũi tên gọi lại lệnh cũ, Ctrl+C để huỷ.'),

  editing: L('Editing {path} on {host}', 'Đang sửa {path} trên {host}'),
  newFile: L('new file', 'file mới'),
  readOnly: L('Read only: this user may not write here. Leave, and try again with sudo.', 'Chỉ đọc: user này không được ghi ở đây. Hãy thoát ra và thử lại với sudo.'),
  save: L('Save and close', 'Lưu và đóng'),
  leave: L('Close without saving', 'Đóng, không lưu'),

  finished: L('Job done', 'Hoàn thành'),
  objectives: L('Objectives', 'Mục tiêu'),
  done: L('done', 'xong'),
  earlier: L('{phase}: {done} of {total} done', '{phase}: xong {done}/{total}'),
  holds: L('In this phase a tick stays only while the repair holds.', 'Ở giai đoạn này, dấu tích chỉ còn chừng nào bản vá còn đứng vững.'),

  hint: L('Give me a hint', 'Cho tôi một gợi ý'),
  commands: L('Show the commands', 'Cho xem các lệnh'),
  commandsNote: L('One way to do it. Click a line to put it on the command line, then press Enter.', 'Một cách làm. Bấm vào một dòng để đưa nó xuống dòng lệnh, rồi nhấn Enter.'),
  cost: L('Each one costs points.', 'Mỗi lần xem sẽ trừ điểm.'),
  use: L('Put on the command line: {command}', 'Đưa xuống dòng lệnh: {command}'),

  restart: L('Start over', 'Làm lại từ đầu'),
  restartYes: L('Yes, rebuild', 'Đồng ý, dựng lại'),
  restartNo: L('Keep going', 'Làm tiếp'),
  score: L('Score {score} of 100. Hints: {hints}. Mistakes: {mistakes}.', 'Điểm {score}/100. Gợi ý: {hints}. Lỗi: {mistakes}.'),
} as const;
