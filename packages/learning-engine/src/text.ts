import type { UnitKind } from '@techverse/domain-contracts';
import { L, type LocalizedText } from '@techverse/i18n';
import type { IconName } from '@techverse/ui';

/** Interface strings of the shared learning experience. Content lives in the domains. */
export const MODE: Record<UnitKind, { label: LocalizedText; icon: IconName; hint: LocalizedText }> = {
  theory: { label: L('Theory', 'Lý thuyết'), icon: 'book', hint: L('Read, then pass the knowledge check.', 'Đọc, rồi vượt qua bài kiểm tra kiến thức.') },
  visualization: { label: L('Visualization', 'Trực quan'), icon: 'eye', hint: L('Watch the mechanism run, step by step.', 'Xem cơ chế vận hành, từng bước một.') },
  lab: { label: L('Hands-on lab', 'Thực hành'), icon: 'flask', hint: L('Change the configuration and see what happens.', 'Đổi cấu hình và xem điều gì xảy ra.') },
  challenge: { label: L('Challenge', 'Thử thách'), icon: 'flag', hint: L('Something is broken. Find out why and fix it.', 'Có thứ gì đó đang hỏng. Tìm nguyên nhân và sửa nó.') },
};

export const TEXT = {
  // Building shell
  back: L('Back to {name}', 'Quay lại {name}'),
  units: L('{done} of {total} units', '{done}/{total} bài'),
  minutes: L('{n} min', '{n} phút'),
  completed: L('Completed', 'Hoàn thành'),
  loading: L('Opening the doors…', 'Đang mở cửa…'),
  loadFailed: L('This building could not be loaded. Check your connection and try again.', 'Không tải được toà nhà này. Hãy kiểm tra kết nối và thử lại.'),
  retry: L('Try again', 'Thử lại'),
  nextUp: L('Next up', 'Tiếp theo'),
  continue: L('Continue', 'Tiếp tục'),
  buildingDone: L('You have finished everything in this building.', 'Bạn đã hoàn thành mọi thứ trong toà nhà này.'),
  unitDone: L('Unit complete', 'Đã hoàn thành bài'),
  contents: L('Contents', 'Nội dung'),
  mastery: L('Mastery {percent}%', 'Thành thạo {percent}%'),

  // Trace viewer
  topology: L('Topology', 'Sơ đồ mạng'),
  ladder: L('Ladder', 'Sơ đồ bậc thang'),
  viewAs: L('View as', 'Kiểu xem'),
  timeline: L('Timeline', 'Dòng thời gian'),
  inspector: L('Inspector', 'Soi gói tin'),
  ready: L('Press play, or step through one event at a time.', 'Nhấn phát, hoặc đi từng sự kiện một.'),
  simulation: L('Simulation', 'Mô phỏng'),
  simulationHint: L('Computed in your browser by a deterministic simulator. No real packets are sent.', 'Được tính ngay trong trình duyệt bằng bộ mô phỏng tất định. Không có gói tin thật nào được gửi.'),
  delivered: L('delivered', 'đã đến'),
  dropped: L('dropped', 'bị loại bỏ'),
  success: L('success', 'thành công'),
  error: L('failed', 'thất bại'),
  keys: L('Space plays or pauses, the arrow keys step.', 'Phím cách để phát hoặc dừng, phím mũi tên để đi từng bước.'),

  // Lesson
  check: L('Knowledge check', 'Kiểm tra kiến thức'),
  checkHint: L('Answer every question correctly to complete this unit.', 'Trả lời đúng mọi câu để hoàn thành bài này.'),
  question: L('Question {n}', 'Câu {n}'),
  submit: L('Check answers', 'Kiểm tra đáp án'),
  tryAgain: L('Try the ones you missed', 'Làm lại những câu sai'),
  correct: L('Correct', 'Đúng'),
  incorrect: L('Not quite', 'Chưa đúng'),
  score: L('{correct} of {total} correct', 'Đúng {correct}/{total} câu'),
  lessonFailed: L('This lesson could not be loaded.', 'Không tải được bài học này.'),

  // Visualization
  scenario: L('Scenario', 'Kịch bản'),

  // Lab
  goal: L('Goal', 'Mục tiêu'),
  configuration: L('Configuration', 'Cấu hình'),
  run: L('Run simulation', 'Chạy mô phỏng'),
  rerun: L('Run again', 'Chạy lại'),
  reset: L('Reset', 'Đặt lại'),
  skip: L('Skip to the result', 'Xem ngay kết quả'),
  expected: L('Expected results', 'Kết quả mong đợi'),
  expectedPending: L('Evaluated when the run finishes.', 'Được đánh giá khi lượt chạy kết thúc.'),
  labIdle: L('Set the parameters, then run the simulation to see what happens.', 'Chỉnh tham số rồi chạy mô phỏng để xem hệ thống phản ứng thế nào.'),
  labPassed: L('All expected results met. Lab complete.', 'Đạt mọi kết quả mong đợi. Hoàn thành bài lab.'),
  labFailed: L('Not there yet: adjust the configuration and run again.', 'Chưa đạt: hãy chỉnh cấu hình và chạy lại.'),
  labError: L('This configuration could not be simulated: {message}', 'Không mô phỏng được cấu hình này: {message}'),
  driverMissing: L(
    'This lab runs on the “{driver}” runner, which is not available in this release.',
    'Bài lab này chạy trên trình chạy “{driver}”, hiện chưa có trong bản phát hành này.',
  ),
  addRow: L('Add row', 'Thêm dòng'),
  removeRow: L('Remove row {n}', 'Xoá dòng {n}'),
  phase: {
    idle: L('Idle', 'Chưa chạy'),
    ready: L('Configured', 'Đã cấu hình'),
    running: L('Running', 'Đang chạy'),
    succeeded: L('Succeeded', 'Thành công'),
    failed: L('Failed', 'Thất bại'),
  },
  on: L('On', 'Bật'),
  off: L('Off', 'Tắt'),

  // Challenge
  briefing: L('Briefing', 'Tình huống'),
  objective: L('Objective', 'Mục tiêu'),
  symptom: L('Symptom', 'Triệu chứng'),
  symptomHint: L('Replay what the users are seeing.', 'Xem lại điều người dùng đang gặp.'),
  investigate: L('Investigate', 'Điều tra'),
  investigateHint: L('Run diagnostics. The output is computed from the broken system.', 'Chạy các lệnh chẩn đoán. Kết quả được tính từ chính hệ thống đang lỗi.'),
  terminalEmpty: L('Pick a command to run it.', 'Chọn một lệnh để chạy.'),
  hints: L('Hints', 'Gợi ý'),
  hintCost: L('Each hint costs 15 points.', 'Mỗi gợi ý trừ 15 điểm.'),
  revealHint: L('Reveal hint {n}', 'Mở gợi ý {n}'),
  fix: L('Apply a fix', 'Áp dụng cách sửa'),
  fixHint: L('Choose what to change. A wrong fix costs 20 points.', 'Chọn điều cần thay đổi. Sửa sai bị trừ 20 điểm.'),
  apply: L('Apply fix', 'Áp dụng'),
  solved: L('Solved · {score} points', 'Đã giải · {score} điểm'),
  notSolved: L('That did not fix it', 'Cách này chưa giải quyết được'),
  solution: L('What was going on', 'Chuyện gì đã xảy ra'),
  afterFix: L('After your fix', 'Sau khi sửa'),
} as const;
